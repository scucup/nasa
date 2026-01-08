import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";

export async function GET() {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;
    const rows = await sql`
      SELECT id, name, email, image, user_role 
      FROM auth_users 
      WHERE id = ${userId} 
      LIMIT 1
    `;

    const user = rows?.[0] || null;
    return Response.json({ user });
  } catch (err) {
    console.error("GET /api/profile error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function PUT(request) {
  try {
    const session = await auth();
    if (!session || !session.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;

    // NEW: Only leaders are allowed to change roles. This prevents privilege escalation.
    const roleRows = await sql`
      SELECT user_role FROM auth_users WHERE id = ${userId} LIMIT 1
    `;
    const currentRole = roleRows?.[0]?.user_role || "sales";
    if (currentRole !== "leader") {
      return Response.json(
        { error: "Only leaders can change roles" },
        { status: 403 },
      );
    }

    const body = await request.json();
    const { user_role } = body || {};

    // Validate the role
    const validRoles = ["leader", "sales", "accounting", "engineer"];
    if (!user_role || !validRoles.includes(user_role)) {
      return Response.json(
        { error: "Invalid role. Must be one of: " + validRoles.join(", ") },
        { status: 400 },
      );
    }

    // Update the user's role (self-only since there is no id param)
    const result = await sql`
      UPDATE auth_users 
      SET user_role = ${user_role} 
      WHERE id = ${userId} 
      RETURNING id, name, email, image, user_role
    `;

    const updatedUser = result?.[0] || null;

    if (!updatedUser) {
      return Response.json({ error: "User not found" }, { status: 404 });
    }

    return Response.json({ user: updatedUser });
  } catch (err) {
    console.error("PUT /api/profile error", err);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
