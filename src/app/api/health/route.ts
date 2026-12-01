import { NextResponse } from 'next/server';
import { dbQueryOne } from '@/lib/db';

export async function GET() {
  try {
    await dbQueryOne('SELECT 1 AS ok');
    return NextResponse.json({
      status: 'ok',
      db: 'postgresql-local',
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('Healthcheck DB error:', err);
    return NextResponse.json(
      {
        status: 'error',
        db: 'unreachable',
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
