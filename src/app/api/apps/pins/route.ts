import { NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/apps/http";
import { parsePins, PINS_KEY } from "@/lib/apps/pins";
import { deleteSettingsKey, getSettingsKey, setSettingsKey } from "@/lib/settings";

/** `{ pins: string[] | null }`: null means the user never chose, so the default (all full apps) applies. */
export async function GET() {
  return withUser(async ({ userId }) => {
    const raw = await getSettingsKey(userId, PINS_KEY);
    let pins: string[] | undefined;
    try {
      pins = raw === null ? undefined : parsePins(JSON.parse(raw));
    } catch {
      pins = undefined;
    }
    return NextResponse.json({ pins: pins ?? null });
  });
}

/** Body `{ pins: string[] }`, or `{ pins: null }` to go back to the default. */
export async function PUT(req: NextRequest) {
  return withUser(async ({ userId }) => {
    const body = await req.json().catch(() => null);
    if (body?.pins === null) {
      await deleteSettingsKey(userId, PINS_KEY);
      return NextResponse.json({ pins: null });
    }
    const pins = parsePins(body?.pins);
    if (!pins) return NextResponse.json({ error: "pins must be a list of app ids" }, { status: 400 });
    await setSettingsKey(userId, PINS_KEY, JSON.stringify(pins));
    return NextResponse.json({ pins });
  });
}
