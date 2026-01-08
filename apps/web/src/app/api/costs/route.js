import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";

// GET /api/costs?search=&cost_type=&project_id=&from=&to=&expense_type=&page=1&limit=10
export async function GET(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") || "";
    const cost_type = searchParams.get("cost_type") || "";
    const project_id = searchParams.get("project_id") || "";
    const expense_type = (searchParams.get("expense_type") || "").toLowerCase(); // 'project' | 'operational'
    const from = searchParams.get("from") || ""; // purchase_date >= from
    const to = searchParams.get("to") || ""; // purchase_date <= to
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "10");
    const offset = (page - 1) * limit;

    const whereClauses = ["1=1"];
    const values = [];

    if (search) {
      whereClauses.push(
        `(LOWER(pc.description) LIKE LOWER('%' || $${values.length + 1} || '%') OR LOWER(pc.vendor) LIKE LOWER('%' || $${values.length + 1} || '%') OR LOWER(pc.receipt_number) LIKE LOWER('%' || $${values.length + 1} || '%'))`,
      );
      values.push(search);
    }
    if (cost_type) {
      whereClauses.push(`pc.cost_type = $${values.length + 1}`);
      values.push(cost_type);
    }
    if (project_id) {
      whereClauses.push(`pc.project_id = $${values.length + 1}`);
      values.push(parseInt(project_id));
    }
    if (expense_type === "project") {
      whereClauses.push(`pc.project_id IS NOT NULL`);
    } else if (expense_type === "operational") {
      whereClauses.push(`pc.project_id IS NULL`);
    }
    if (from) {
      whereClauses.push(`pc.purchase_date >= $${values.length + 1}`);
      values.push(from);
    }
    if (to) {
      whereClauses.push(`pc.purchase_date <= $${values.length + 1}`);
      values.push(to);
    }

    const where = whereClauses.join(" AND ");

    const countSql = `
      SELECT COUNT(*)::int AS total
      FROM project_costs pc
      LEFT JOIN projects p ON pc.project_id = p.id
      WHERE ${where}
    `;
    const [{ total }] = await sql(countSql, values);
    const pages = Math.max(1, Math.ceil((total || 0) / limit));

    const listSql = `
      SELECT 
        pc.*, 
        p.project_number, p.title AS project_title
      FROM project_costs pc
      LEFT JOIN projects p ON pc.project_id = p.id
      WHERE ${where}
      ORDER BY pc.purchase_date DESC NULLS LAST, pc.created_at DESC
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}
    `;
    const rows = await sql(listSql, [...values, limit, offset]);

    return Response.json({
      costs: rows || [],
      pagination: { page, limit, total: total || 0, pages },
    });
  } catch (err) {
    console.error("GET /api/costs error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

// POST /api/costs
export async function POST(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;
    const roleRes =
      await sql`SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1`;
    const role = roleRes[0]?.user_role || "sales";
    if (!["leader", "engineer", "accounting"].includes(role)) {
      return Response.json({ error: "Permission denied" }, { status: 403 });
    }

    const body = await request.json();
    const {
      project_id = null,
      expense_type = null, // 'project' | 'operational' (optional hint)
      category = null, // operational category (UI-level)
      cost_type, // 'labor' | 'material' | 'equipment' | 'subcontractor' | 'travel' | 'other'
      description,
      material_id = null,
      quantity = 1,
      unit_cost = 0,
      total_cost = null,
      purchase_date = null,
      vendor = null,
      receipt_number = null,
    } = body;

    if (!cost_type) {
      return Response.json({ error: "cost_type is required" }, { status: 400 });
    }
    if (!description || !description.trim()) {
      return Response.json(
        { error: "description is required" },
        { status: 400 },
      );
    }

    // If explicit expense_type provided, enforce project requirement accordingly
    const isOperational =
      (expense_type || "").toLowerCase() === "operational" ||
      (!project_id && expense_type == null);
    if (!isOperational && !project_id) {
      return Response.json(
        { error: "project_id is required for project expenses" },
        { status: 400 },
      );
    }

    const qty = parseFloat(quantity || 1);
    const uCost = parseFloat(unit_cost || 0);
    const tCost = total_cost != null ? parseFloat(total_cost) : qty * uCost;

    // Persist UI category by prefixing description when operational and category provided
    const finalDescription =
      isOperational && category
        ? `[${String(category).toLowerCase()}] ${description.trim()}`
        : description.trim();

    const [inserted] = await sql`
      INSERT INTO project_costs (
        project_id, cost_type, description, material_id, quantity, unit_cost, total_cost,
        purchase_date, vendor, receipt_number, created_by, approval_status
      ) VALUES (
        ${project_id ? parseInt(project_id) : null}, ${cost_type}, ${finalDescription}, ${material_id ? parseInt(material_id) : null},
        ${qty}, ${uCost}, ${tCost}, ${purchase_date}, ${vendor}, ${receipt_number}, ${userId}, 'pending'
      )
      RETURNING *
    `;

    return Response.json({ cost: inserted, message: "Expense added" });
  } catch (err) {
    console.error("POST /api/costs error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
