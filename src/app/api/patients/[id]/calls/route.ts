import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { clinicianOrNull } from "@/lib/auth";
import { startIntakeCall } from "@/lib/calls/start";
import { sameOriginRequest } from "@/lib/csrf";

const Body = z.object({
  idempotencyKey: z.uuid(),
  consentConfirmed: z.literal(true),
  mockScenario: z.string().max(40).optional(),
});

/** JSON equivalent of the "Start intake call" dialog (same code path and guarantees). */
export async function POST(req: Request, ctx: RouteContext<"/api/patients/[id]/calls">) {
  if (!sameOriginRequest(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const clinician = await clinicianOrNull();
  if (!clinician) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Patient consent must be confirmed and a valid idempotencyKey supplied." }, { status: 400 });

  const result = await startIntakeCall(clinician, { patientId: id, ...parsed.data });
  revalidatePath(`/patients/${id}`);
  if (result.ok) return NextResponse.json(result, { status: 201 });
  const status = /already active/.test(result.error) ? 409 : /not found|Invalid/.test(result.error) ? 404 : 422;
  return NextResponse.json(result, { status });
}
