import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";

export async function GET(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "10");
    const search = searchParams.get("search") || "";
    const status = searchParams.get("status") || "";

    const offset = (page - 1) * limit;

    // Get user role to determine access
    const userId = session.user.id;
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "sales";

    // Base query
    let whereConditions = ["1=1"];
    let queryParams = [];

    if (search) {
      whereConditions.push(`(
        LOWER(q.title) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(q.quote_number) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(c.company_name) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(q.vessel_name) LIKE LOWER('%' || $${queryParams.length + 1} || '%')
      )`);
      queryParams.push(search);
    }

    if (status) {
      whereConditions.push(`q.status = $${queryParams.length + 1}`);
      queryParams.push(status);
    }

    const whereClause = whereConditions.join(" AND ");

    // For engineers, hide pricing information
    const selectFields =
      userRole === "engineer"
        ? `q.id, q.quote_number, q.title, q.description, q.service_type, 
         q.vessel_name, q.location, q.revision_number,
         q.status, q.valid_until, q.notes, q.created_at, q.updated_at,
         c.company_name as customer_name, 
         u.name as created_by_name,
         p.id as project_id,
         p.project_number,
         p.status as project_status`
        : `q.*, c.company_name as customer_name, u.name as created_by_name, p.id as project_id, p.project_number, p.status as project_status`;

    // Get quotations with customer, creator, and project info
    const quotationsQuery = `
      SELECT ${selectFields}
      FROM quotations q
      LEFT JOIN customers c ON q.customer_id = c.id
      LEFT JOIN auth_users u ON q.created_by = u.id
      LEFT JOIN projects p ON q.id = p.quotation_id
      WHERE ${whereClause}
      ORDER BY q.created_at DESC
      LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}
    `;

    queryParams.push(limit, offset);
    const quotations = await sql(quotationsQuery, queryParams);

    // Get total count
    const countQuery = `
      SELECT COUNT(*) as total
      FROM quotations q
      LEFT JOIN customers c ON q.customer_id = c.id
      LEFT JOIN projects p ON q.id = p.quotation_id
      WHERE ${whereClause}
    `;

    const countResult = await sql(countQuery, queryParams.slice(0, -2)); // Remove limit and offset
    const total = parseInt(countResult[0]?.total || 0);

    return Response.json({
      quotations: quotations || [],
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("GET /api/quotations error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Check user role - only leaders and sales can create quotations
    const userId = session.user.id;
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "sales";

    if (userRole !== "leader" && userRole !== "sales") {
      return Response.json(
        { error: "Insufficient permissions" },
        { status: 403 },
      );
    }

    const body = await request.json();
    const {
      customer_id,
      title,
      description,
      service_type,
      vessel_name,
      location,
      revision_number = 0,
      labor_hours = 0,
      labor_rate = 0,
      materials_cost = 0,
      profit_margin = 0,
      time_estimation_supply,
      time_estimation_work,
      payment_percentage = 100,
      payment_timing = "Upon work completion",
      validity_days = 7,
      other_terms,
      valid_until,
      notes,
      line_items = [],
      scope_work = [],
      // optionally the new hierarchical groups payload (UI refactor)
      scope_of_work_groups = [],
      // NEW: per-quotation currency (defaults to IDR if not provided or invalid)
      currency: bodyCurrency,
    } = body;

    if (!customer_id || !title) {
      return Response.json(
        {
          error: "Customer and title are required",
        },
        { status: 400 },
      );
    }

    // Normalize currency to allowed set (IDR, USD, SGD)
    const allowed = ["IDR", "USD", "SGD"];
    const currency = (bodyCurrency || "IDR").toString().toUpperCase();
    const safeCurrency = allowed.includes(currency) ? currency : "IDR";

    // Generate quote number
    const yearMonth = new Date().toISOString().slice(0, 7).replace("-", "");
    const countResult = await sql`
      SELECT COUNT(*) as count 
      FROM quotations 
      WHERE quote_number LIKE ${"Q-" + yearMonth + "%"}
    `;
    const count = parseInt(countResult[0]?.count || 0) + 1;
    const quote_number = `Q-${yearMonth}-${count.toString().padStart(3, "0")}`;

    // If UI sent hierarchical groups, flatten them into line_items and scope_work
    let finalLineItems = Array.isArray(line_items) ? [...line_items] : [];
    let finalScopeWork = Array.isArray(scope_work) ? [...scope_work] : [];

    if (Array.isArray(scope_of_work_groups) && scope_of_work_groups.length) {
      finalLineItems = [];
      finalScopeWork = [];
      scope_of_work_groups.forEach((group, gIdx) => {
        const title = (group?.title || "").trim();
        if (title) {
          // Use group title as a row in quotation_scope_work (description required)
          finalScopeWork.push({
            description: title,
            work_category: null,
            estimated_hours: 0,
          });
        }
        (group?.items || []).forEach((it, iIdx) => {
          finalLineItems.push({
            description: it.description || "",
            quantity: it.quantity || 0,
            unit_type: it.unit_type || "Unit",
            unit_price: it.unit_price || 0,
            item_type: it.item_type || "material",
            material_id: it.material_id || null,
            scope_group: title || null, // NEW: persist group title per item
          });
        });
      });
    }

    // Calculate costs from line items
    let total_materials_cost = 0;
    for (const item of finalLineItems) {
      total_materials_cost +=
        parseFloat(item.quantity || 0) * parseFloat(item.unit_price || 0);
    }

    const labor_cost = parseFloat(labor_hours) * parseFloat(labor_rate);
    const total_cost =
      labor_cost + total_materials_cost + parseFloat(materials_cost);
    const profit_amount = total_cost * (parseFloat(profit_margin) / 100);
    const final_price = total_cost + profit_amount;

    // Create the quotation first (ADD currency field)
    const quotationResult = await sql`
      INSERT INTO quotations (
        quote_number, customer_id, created_by, title, description, service_type,
        vessel_name, location, revision_number,
        labor_hours, labor_rate, labor_cost, materials_cost, total_cost,
        profit_margin, final_price, 
        time_estimation_supply, time_estimation_work, 
        payment_percentage, payment_timing, validity_days, other_terms,
        valid_until, notes, status,
        currency
      )
      VALUES (
        ${quote_number}, ${customer_id}, ${userId}, ${title}, ${description || null},
        ${service_type || null}, ${vessel_name || null}, ${location || null}, ${revision_number},
        ${labor_hours}, ${labor_rate}, ${labor_cost},
        ${total_materials_cost}, ${total_cost}, ${profit_margin}, ${final_price},
        ${time_estimation_supply || null}, ${time_estimation_work || null},
        ${payment_percentage}, ${payment_timing}, ${validity_days}, ${other_terms || null},
        ${valid_until || null}, ${notes || null}, 'draft',
        ${safeCurrency}
      )
      RETURNING *
    `;

    const quotation = quotationResult[0];

    // Insert line items (now supporting scope_group)
    for (let i = 0; i < finalLineItems.length; i++) {
      const item = finalLineItems[i];
      const line_total =
        parseFloat(item.quantity || 0) * parseFloat(item.unit_price || 0);

      await sql`
        INSERT INTO quotation_line_items (
          quotation_id, material_id, description, quantity, unit_type, 
          unit_price, line_total, line_order, item_type, scope_group
        )
        VALUES (
          ${quotation.id}, ${item.material_id || null}, ${item.description},
          ${item.quantity || 1}, ${item.unit_type || "Unit"}, 
          ${item.unit_price || 0}, ${line_total}, ${i + 1}, ${item.item_type || "material"}, ${item.scope_group || null}
        )
      `;
    }

    // Insert scope of work (use the possibly rebuilt finalScopeWork)
    for (let i = 0; i < finalScopeWork.length; i++) {
      const work = finalScopeWork[i];
      await sql`
        INSERT INTO quotation_scope_work (
          quotation_id, step_number, description, work_category, estimated_hours
        )
        VALUES (
          ${quotation.id}, ${i + 1}, ${work.description},
          ${work.work_category || null}, ${work.estimated_hours || 0}
        )
      `;
    }

    return Response.json({ quotation }, { status: 201 });
  } catch (err) {
    console.error("POST /api/quotations error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
