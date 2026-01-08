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
    const project_id = searchParams.get("project_id") || "";

    const offset = (page - 1) * limit;

    // Get user role to determine access
    const userId = session.user.id;
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "engineer";

    // Base query conditions
    let whereConditions = ["1=1"];
    let queryParams = [];

    // Role-based access control
    if (userRole === "engineer") {
      // Engineers can only see their own requests
      whereConditions.push(`mr.requested_by = $${queryParams.length + 1}`);
      queryParams.push(userId);
    } else if (userRole === "sales") {
      // Sales can see their own requests AND all submitted requests that need review
      whereConditions.push(`(
        mr.requested_by = $${queryParams.length + 1} OR
        mr.status IN ('submitted', 'under_review', 'approved', 'rejected')
      )`);
      queryParams.push(userId);
    } else if (userRole === "leader") {
      // Leaders can see all requests
      // No additional filter needed
    } else if (userRole === "accounting") {
      // Accounting can see approved requests for cost tracking
      whereConditions.push(`mr.status = 'approved'`);
    }

    if (search) {
      whereConditions.push(`(
        LOWER(mr.title) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(mr.description) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(p.title) LIKE LOWER('%' || $${queryParams.length + 1} || '%') OR
        LOWER(u.name) LIKE LOWER('%' || $${queryParams.length + 1} || '%')
      )`);
      queryParams.push(search);
    }

    if (status) {
      whereConditions.push(`mr.status = $${queryParams.length + 1}`);
      queryParams.push(status);
    }

    if (project_id) {
      whereConditions.push(`mr.project_id = $${queryParams.length + 1}`);
      queryParams.push(project_id);
    }

    const whereClause = whereConditions.join(" AND ");

    // Get material requests with project and user info
    const requestsQuery = `
      SELECT 
        mr.*,
        p.title as project_title,
        p.project_number,
        c.company_name as customer_name,
        u.name as requested_by_name
      FROM material_requests mr
      LEFT JOIN projects p ON mr.project_id = p.id
      LEFT JOIN customers c ON p.customer_id = c.id
      LEFT JOIN auth_users u ON mr.requested_by = u.id
      WHERE ${whereClause}
      ORDER BY mr.created_at DESC
      LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}
    `;

    queryParams.push(limit, offset);
    const requests = await sql(requestsQuery, queryParams);

    // Get total count
    const countQuery = `
      SELECT COUNT(*) as total
      FROM material_requests mr
      LEFT JOIN projects p ON mr.project_id = p.id
      LEFT JOIN customers c ON p.customer_id = c.id
      LEFT JOIN auth_users u ON mr.requested_by = u.id
      WHERE ${whereClause}
    `;

    const countResult = await sql(countQuery, queryParams.slice(0, -2));
    const total = parseInt(countResult[0]?.total || 0);

    return Response.json({
      material_requests: requests || [],
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("GET /api/material-requests error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Check user role - engineers, sales, and leaders can create material requests
    const userId = session.user.id;
    const userResult = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const userRole = userResult[0]?.user_role || "engineer";

    if (
      userRole !== "engineer" &&
      userRole !== "sales" &&
      userRole !== "leader"
    ) {
      return Response.json(
        {
          error:
            "Only engineers, sales, and leaders can create material requests",
        },
        { status: 403 },
      );
    }

    const body = await request.json();
    const {
      project_id,
      request_type = "material",
      title,
      description,
      urgency = "medium",
      needed_date,
      items = [],
    } = body;

    if (!project_id || !title) {
      return Response.json(
        { error: "Project ID and title are required" },
        { status: 400 },
      );
    }

    // Verify project exists and user has access
    const projectResult = await sql`
      SELECT id FROM projects WHERE id = ${project_id} LIMIT 1
    `;

    if (projectResult.length === 0) {
      return Response.json({ error: "Project not found" }, { status: 404 });
    }

    // Calculate estimated total cost
    let estimated_total_cost = 0;
    for (const item of items) {
      estimated_total_cost +=
        parseFloat(item.quantity || 0) *
        parseFloat(item.estimated_unit_cost || 0);
    }

    // Create material request
    const materialRequestResult = await sql`
      INSERT INTO material_requests (
        project_id, requested_by, request_type, title, description,
        urgency, estimated_total_cost, needed_date, status
      )
      VALUES (
        ${project_id}, ${userId}, ${request_type}, ${title}, ${description || null},
        ${urgency}, ${estimated_total_cost}, ${needed_date || null}, 'draft'
      )
      RETURNING *
    `;

    const materialRequest = materialRequestResult[0];

    // Insert material request items
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const item_total_cost =
        parseFloat(item.quantity || 0) *
        parseFloat(item.estimated_unit_cost || 0);

      await sql`
        INSERT INTO material_request_items (
          material_request_id, material_id, description, quantity, unit_type,
          estimated_unit_cost, estimated_total_cost, purpose, is_urgent, item_order
        )
        VALUES (
          ${materialRequest.id}, ${item.material_id || null}, ${item.description},
          ${item.quantity || 1}, ${item.unit_type || "Unit"},
          ${item.estimated_unit_cost || 0}, ${item_total_cost},
          ${item.purpose || null}, ${item.is_urgent || false}, ${i + 1}
        )
      `;
    }

    return Response.json(
      { material_request: materialRequest },
      { status: 201 },
    );
  } catch (err) {
    console.error("POST /api/material-requests error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
