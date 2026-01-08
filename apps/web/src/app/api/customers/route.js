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

    const offset = (page - 1) * limit;

    // Build a fully-parameterized WHERE clause
    const whereParts = ["1=1"];
    const params = [];

    if (search) {
      const idx = params.length + 1;
      whereParts.push(
        `(LOWER(company_name) LIKE LOWER('%' || $${idx} || '%') OR LOWER(contact_name) LIKE LOWER('%' || $${idx} || '%') OR LOWER(email) LIKE LOWER('%' || $${idx} || '%') OR LOWER(phone) LIKE LOWER('%' || $${idx} || '%'))`,
      );
      params.push(search);
    }

    const where = whereParts.join(" AND ");

    // Count
    const countSql = `SELECT COUNT(*)::int AS total FROM customers WHERE ${where}`;
    const [{ total }] = await sql(countSql, params);

    // List (parameterize limit/offset as well)
    const listSql = `
      SELECT * FROM customers 
      WHERE ${where}
      ORDER BY company_name ASC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;
    const customers = await sql(listSql, [...params, limit, offset]);

    return Response.json({
      customers: customers || [],
      pagination: {
        page,
        limit,
        total: total || 0,
        pages: Math.ceil((total || 0) / limit),
      },
    });
  } catch (err) {
    console.error("GET /api/customers error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Check user role - only leaders and sales can create customers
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
      company_name,
      contact_name,
      email,
      phone,
      address,
      city,
      state,
      zip_code,
    } = body;

    if (!company_name) {
      return Response.json(
        {
          error: "Company name is required",
        },
        { status: 400 },
      );
    }

    const result = await sql`
      INSERT INTO customers (
        company_name, contact_name, email, phone, address, city, state, zip_code
      )
      VALUES (
        ${company_name}, ${contact_name || null}, ${email || null}, 
        ${phone || null}, ${address || null}, ${city || null}, 
        ${state || null}, ${zip_code || null}
      )
      RETURNING *
    `;

    return Response.json({ customer: result[0] }, { status: 201 });
  } catch (err) {
    console.error("POST /api/customers error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
