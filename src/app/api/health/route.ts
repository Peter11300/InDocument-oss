import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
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
