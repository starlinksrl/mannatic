import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

const UPLOADS_ROOT = path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), 'uploads'));
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

function sanitizeSegment(seg: string): string {
  return seg.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^\.+/, '');
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') || '';
    let buffer: Buffer;
    let fileName = 'file';
    let folder = 'attachments';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      const folderField = formData.get('folder');
      const fileNameField = formData.get('fileName');

      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: 'Nessun file ricevuto.' }, { status: 400 });
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: 'File troppo grande (max 50MB).' }, { status: 413 });
      }
      const arrayBuf = await file.arrayBuffer();
      buffer = Buffer.from(arrayBuf);
      fileName = typeof fileNameField === 'string' && fileNameField ? fileNameField : file.name || 'file';
      folder = typeof folderField === 'string' && folderField ? folderField : 'attachments';
    } else {
      const json = await request.json();
      const { base64, fileName: fn, folder: fl } = json || {};
      if (!base64 || typeof base64 !== 'string') {
        return NextResponse.json({ error: 'Payload mancante.' }, { status: 400 });
      }
      const raw = base64.includes(';base64,') ? base64.split(';base64,')[1] : base64;
      buffer = Buffer.from(raw, 'base64');
      if (buffer.length > MAX_FILE_SIZE) {
        return NextResponse.json({ error: 'File troppo grande (max 50MB).' }, { status: 413 });
      }
      fileName = fn || 'file';
      folder = fl || 'attachments';
    }

    const safeFolder = folder
      .split('/')
      .map(sanitizeSegment)
      .filter(Boolean)
      .join('/') || 'attachments';
    const safeFileName = `${Date.now()}_${sanitizeSegment(fileName) || 'file'}`;
    const relativePath = `${safeFolder}/${safeFileName}`;
    const fullPath = path.resolve(UPLOADS_ROOT, relativePath);

    if (!fullPath.startsWith(UPLOADS_ROOT + path.sep)) {
      return NextResponse.json({ error: 'Percorso non valido.' }, { status: 400 });
    }

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buffer);

    const url = `/api/storage/file/${relativePath}`;
    return NextResponse.json({ url, path: relativePath });
  } catch (err: any) {
    console.error('Local storage upload error:', err);
    return NextResponse.json({ error: err?.message || 'Errore durante il caricamento.' }, { status: 500 });
  }
}
