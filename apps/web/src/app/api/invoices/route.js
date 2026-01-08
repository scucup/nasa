import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";

export async function GET(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") || "";
    const status = searchParams.get("status") || "";
    const customer_id = searchParams.get("customer_id") || "";
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "10");
    const offset = (page - 1) * limit;

    let whereConditions = ["1=1"];
    let queryParams = [];

    if (search) {
      whereConditions.push(`(
        LOWER(i.invoice_number) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(c.company_name) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(c.contact_name) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(p.project_number) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(p.title) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(i.notes) LIKE LOWER('%' || $${queryParams.length + 1} || '%')
      )`);
      queryParams.push(search);
    }

    if (status) {
      whereConditions.push(`i.status = $${queryParams.length + 1}`);
      queryParams.push(status);
    }

    if (customer_id) {
      whereConditions.push(`i.customer_id = $${queryParams.length + 1}`);
      queryParams.push(parseInt(customer_id));
    }

    const whereClause = whereConditions.join(" AND ");

    // Get total count for pagination
    const countQuery = `
      SELECT COUNT(*) as total FROM invoices i
      LEFT JOIN customers c ON i.customer_id = c.id
      LEFT JOIN projects p ON i.project_id = p.id
      WHERE ${whereClause}
    `;
    const countResult = await sql(countQuery, queryParams);
    const total = parseInt(countResult[0]?.total || 0);
    const pages = Math.ceil(total / limit);

    // Get invoices with related data
    const invoicesQuery = `
      SELECT 
        i.*,
        c.company_name as customer_name,
        c.contact_name,
        p.project_number,
        p.title as project_title,
        u.name as created_by_name
      FROM invoices i
      LEFT JOIN customers c ON i.customer_id = c.id
      LEFT JOIN projects p ON i.project_id = p.id
      LEFT JOIN auth_users u ON i.created_by = u.id
      WHERE ${whereClause}
      ORDER BY i.created_at DESC
      LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}
    `;

    const invoices = await sql(invoicesQuery, [...queryParams, limit, offset]);

    return Response.json({
      invoices: invoices || [],
      pagination: {
        page,
        limit,
        total,
        pages,
      },
    });
  } catch (err) {
    console.error("GET /api/invoices error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;

    // Get user role
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "sales";

    // Check permissions - leaders and accounting can create invoices
    if (!["leader", "accounting"].includes(userRole)) {
      return Response.json({ error: "Permission denied" }, { status: 403 });
    }

    const body = await request.json();
    const {
      project_id = null,
      customer_id,
      issue_date,
      payment_terms = "Net 30",
      tax_rate = 0,
      notes = null,
      line_items = [],
    } = body;

    // Validate required fields
    if (!customer_id) {
      return Response.json(
        { error: "Customer ID is required" },
        { status: 400 },
      );
    }

    if (!issue_date) {
      return Response.json(
        { error: "Issue date is required" },
        { status: 400 },
      );
    }

    if (
      !line_items.length ||
      !line_items.some((item) => item.description && item.description.trim())
    ) {
      return Response.json(
        { error: "At least one line item with description is required" },
        { status: 400 },
      );
    }

    // Verify customer exists
    const customerCheck = await sql`
      SELECT id FROM customers WHERE id = ${parseInt(customer_id)} LIMIT 1
    `;

    if (!customerCheck.length) {
      return Response.json({ error: "Customer not found" }, { status: 404 });
    }

    // If project_id provided, verify it exists and belongs to this customer
    if (project_id) {
      const projectCheck = await sql`
        SELECT id FROM projects 
        WHERE id = ${parseInt(project_id)} AND customer_id = ${parseInt(customer_id)}
        LIMIT 1
      `;

      if (!projectCheck.length) {
        return Response.json(
          { error: "Project not found or doesn't belong to this customer" },
          { status: 404 },
        );
      }
    }

    // Calculate totals
    const subtotal = line_items.reduce((sum, item) => {
      return (
        sum + parseFloat(item.quantity || 0) * parseFloat(item.unit_price || 0)
      );
    }, 0);

    const taxAmount = subtotal * (parseFloat(tax_rate || 0) / 100);
    const totalAmount = subtotal + taxAmount;

    // Calculate due date based on payment terms
    let dueDate = null;
    if (payment_terms === "Due on Receipt") {
      dueDate = issue_date;
    } else if (payment_terms.startsWith("Net ")) {
      const days = parseInt(payment_terms.replace("Net ", ""));
      const issueDateObj = new Date(issue_date);
      issueDateObj.setDate(issueDateObj.getDate() + days);
      dueDate = issueDateObj.toISOString().split("T")[0];
    }

    // Generate invoice number
    const yearMonth = new Date(issue_date)
      .toISOString()
      .slice(0, 7)
      .replace("-", "");
    const lastInvoiceResult = await sql`
      SELECT invoice_number FROM invoices 
      WHERE invoice_number LIKE ${"INV-" + yearMonth + "-%"}
      ORDER BY invoice_number DESC
      LIMIT 1
    `;

    let invoiceNumber;
    if (lastInvoiceResult.length > 0) {
      const lastNumber = parseInt(
        lastInvoiceResult[0].invoice_number.split("-").pop(),
      );
      invoiceNumber = `INV-${yearMonth}-${String(lastNumber + 1).padStart(3, "0")}`;
    } else {
      invoiceNumber = `INV-${yearMonth}-001`;
    }

    // Build VALUES list for line items (only those with description)
    const cleanedItems = line_items
      .map((item, i) => ({
        description: (item.description || "").trim(),
        quantity: parseFloat(item.quantity || 0),
        unit_price: parseFloat(item.unit_price || 0),
        line_order: i + 1,
      }))
      .filter((it) => it.description);

    // Construct parameterized VALUES for bulk insert
    const liParams = [];
    const valuesTuples = cleanedItems
      .map((it) => {
        liParams.push(
          it.description,
          it.quantity,
          it.unit_price,
          it.line_order,
        );
        const base = liParams.length - 3; // description at base, then qty, price, order
        return `($${base}::text, $${base + 1}::numeric, $${base + 2}::numeric, $${base + 3}::int)`;
      })
      .join(", ");

    const insertItemsSql = cleanedItems.length
      ? `INSERT INTO invoice_line_items (invoice_id, description, quantity, unit_price, line_total, line_order)
         SELECT currval('public.invoices_id_seq') AS invoice_id,
                v.description,
                v.quantity,
                v.unit_price,
                (v.quantity * v.unit_price) AS line_total,
                v.line_order
         FROM (VALUES ${valuesTuples}) AS v(description, quantity, unit_price, line_order)`
      : null;

    // Use transaction with a function that returns an array of queries bound to the same txn
    const results = await sql.transaction((tx) => {
      const queries = [
        tx`
          INSERT INTO invoices (
            invoice_number, project_id, customer_id, issue_date, due_date,
            subtotal, tax_rate, tax_amount, total_amount, balance_due,
            status, payment_terms, notes, created_by
          )
          VALUES (
            ${invoiceNumber}, ${project_id ? parseInt(project_id) : null}, ${parseInt(customer_id)}, 
            ${issue_date}, ${dueDate}, ${subtotal.toFixed(2)}, ${parseFloat(tax_rate || 0)},
            ${taxAmount.toFixed(2)}, ${totalAmount.toFixed(2)}, ${totalAmount.toFixed(2)},
            'draft', ${payment_terms}, ${notes}, ${userId}
          )
          RETURNING *
        `,
      ];
      if (insertItemsSql) {
        queries.push(tx(insertItemsSql, liParams));
      }
      return queries;
    });

    const invoiceRow = results[0][0];

    return Response.json({
      invoice: invoiceRow,
      message: "Invoice created successfully",
    });
  } catch (err) {
    console.error("POST /api/invoices error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
