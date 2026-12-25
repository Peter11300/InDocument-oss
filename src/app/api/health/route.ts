import { NextResponse } from 'next/server';
import { unsafePrisma } from '@/lib/scoped-prisma';

export async function GET() {
  try {
    await unsafePrisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, db: 'up' });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        db: 'down',
        ...(process.env.NODE_ENV !== 'production' && {
          error: e instanceof Error ? e.message : 'unknown',
        }),
      },
      { status: 503 },
    );
  }
}
