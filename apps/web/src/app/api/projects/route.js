import sql from "@/app/api/utils/sql.js";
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
    const priority = searchParams.get("priority") || "";
    const offset = (page - 1) * limit;

    const userId = session.user.id;

    // Get user role
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "sales";

    // Build WHERE conditions
    let whereConditions = [];
    let params = [];

    if (search) {
      whereConditions.push(`(
        LOWER(p.project_number) LIKE LOWER($${params.length + 1})
        OR LOWER(p.title) LIKE LOWER($${params.length + 1})
        OR LOWER(c.company_name) LIKE LOWER($${params.length + 1})
      )`);
      params.push(`%${search}%`);
    }

    if (status) {
      whereConditions.push(`p.status = $${params.length + 1}`);
      params.push(status);
    }

    if (priority) {
      whereConditions.push(`p.priority = $${params.length + 1}`);
      params.push(priority);
    }

    // Role-based filtering
    if (userRole === "engineer") {
      whereConditions.push(`p.assigned_engineer = $${params.length + 1}`);
      params.push(userId);
    }

    const whereClause =
      whereConditions.length > 0
        ? `WHERE ${whereConditions.join(" AND ")}`
        : "";

    // Get total count
    const countQuery = `
      SELECT COUNT(*) as total
      FROM projects p
      LEFT JOIN customers c ON p.customer_id = c.id
      ${whereClause}
    `;
    const countResult = await sql(countQuery, params);
    const total = parseInt(countResult[0]?.total || 0);

    // Get projects with pagination
    const projectsQuery = `
      SELECT 
        p.*,
        c.company_name as customer_name,
        c.contact_name,
        c.email as customer_email,
        c.phone as customer_phone,
        q.quote_number,
        q.final_price as quoted_price,
        u.name as engineer_name,
        u.email as engineer_email
      FROM projects p
      LEFT JOIN customers c ON p.customer_id = c.id
      LEFT JOIN quotations q ON p.quotation_id = q.id
      LEFT JOIN auth_users u ON p.assigned_engineer = u.id
      ${whereClause}
      ORDER BY p.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;
    params.push(limit, offset);

    const projects = await sql(projectsQuery, params);

    return Response.json({
      projects,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("GET /api/projects error", err);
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

    // Check user role - only leaders and sales can create projects
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "sales";

    if (userRole !== "leader" && userRole !== "sales") {
      return Response.json(
        { error: "Insufficient permissions to create projects" },
        { status: 403 },
      );
    }

    const body = await request.json();
    const {
      customer_id,
      quotation_id,
      title,
      description,
      assigned_engineer,
      start_date,
      expected_completion,
      priority = "medium",
    } = body;

    // Validate required fields
    if (!customer_id || !title) {
      return Response.json(
        { error: "Customer and title are required" },
        { status: 400 },
      );
    }

    // Generate project number
    const currentYear = new Date().getFullYear();
    const yearSuffix = currentYear.toString().slice(-2);

    const lastProjectResult = await sql`
      SELECT project_number 
      FROM projects 
      WHERE project_number LIKE ${"PRJ" + yearSuffix + "%"}
      ORDER BY id DESC 
      LIMIT 1
    `;

    let projectNumber;
    if (lastProjectResult && lastProjectResult.length > 0) {
      const lastNumber = lastProjectResult[0].project_number;
      const lastSequence = parseInt(lastNumber.slice(-4)) || 0;
      const newSequence = (lastSequence + 1).toString().padStart(4, "0");
      projectNumber = `PRJ${yearSuffix}${newSequence}`;
    } else {
      projectNumber = `PRJ${yearSuffix}0001`;
    }

    // Create project
    const result = await sql`
      INSERT INTO projects (
        project_number,
        customer_id,
        quotation_id,
        title,
        description,
        assigned_engineer,
        start_date,
        expected_completion,
        priority,
        status
      )
      VALUES (
        ${projectNumber},
        ${customer_id},
        ${quotation_id || null},
        ${title},
        ${description || null},
        ${assigned_engineer || userId},
        ${start_date || null},
        ${expected_completion || null},
        ${priority},
        'planning'
      )
      RETURNING *
    `;

    const newProject = result[0];

    // Get complete project data
    const completeProjectResult = await sql`
      SELECT 
        p.*,
        c.company_name as customer_name,
        c.contact_name,
        q.quote_number,
        u.name as engineer_name
      FROM projects p
      LEFT JOIN customers c ON p.customer_id = c.id
      LEFT JOIN quotations q ON p.quotation_id = q.id
      LEFT JOIN auth_users u ON p.assigned_engineer = u.id
      WHERE p.id = ${newProject.id}
    `;

    return Response.json({
      message: "Project created successfully",
      project: completeProjectResult[0],
    });
  } catch (err) {
    console.error("POST /api/projects error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
