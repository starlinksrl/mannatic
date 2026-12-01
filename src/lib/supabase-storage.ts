/**
 * Storage locale su VPS (sostituisce Supabase Storage mantenendo la stessa API).
 * - Lato browser: invia il file a POST /api/storage/upload
 * - Lato server (Node.js): salva direttamente su UPLOADS_DIR (/app/uploads)
 */

const BUCKET_NAME = 'attachments';

export async function ensureAttachmentsBucket(): Promise<string> {
  return BUCKET_NAME;
}

export async function getSignedFileUrl(filePath: string, _expiresInSeconds?: number): Promise<string> {
  if (!filePath) return '';
  if (filePath.startsWith('/api/storage/file/')) return filePath;
  if (filePath.startsWith('data:')) return filePath;

  // Compatibilità con eventuali vecchi URL Supabase Storage
  if (filePath.includes('/storage/v1/object/')) {
    const match = filePath.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/attachments\/([^?]+)/);
    if (match && match[1]) {
      return `/api/storage/file/${decodeURIComponent(match[1])}`;
    }
  }
  if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
    return filePath;
  }

  const clean = filePath.replace(/^\/+/, '');
  return `/api/storage/file/${clean}`;
}

export async function uploadFileToSupabase(
  fileOrBase64: File | string | Buffer,
  fileName: string,
  folder: string = 'attachments'
): Promise<{ url: string; path: string; error?: string }> {
  try {
    // Lato Client (Browser) -> usa API route /api/storage/upload
    if (typeof window !== 'undefined') {
      if (fileOrBase64 instanceof File) {
        const formData = new FormData();
        formData.append('file', fileOrBase64);
        formData.append('fileName', fileName);
        formData.append('folder', folder);

        const res = await fetch('/api/storage/upload', {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          return { url: '', path: '', error: data.error || 'Upload fallito' };
        }
        return { url: data.url, path: data.path };
      } else if (typeof fileOrBase64 === 'string') {
        const res = await fetch('/api/storage/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base64: fileOrBase64, fileName, folder }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { url: '', path: '', error: data.error || 'Upload fallito' };
        }
        return { url: data.url, path: data.path };
      }
    }

    // Lato Server (Node.js) -> scrittura diretta su filesystem locale
    const fs = await import('fs/promises');
    const pathMod = await import('path');

    const uploadsRoot = pathMod.resolve(process.env.UPLOADS_DIR || pathMod.join(process.cwd(), 'uploads'));
    const sanitize = (s: string) => s.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^\.+/, '');
    const safeFolder = folder.split('/').map(sanitize).filter(Boolean).join('/') || 'attachments';
    const safeFileName = `${Date.now()}_${sanitize(fileName) || 'file'}`;
    const relativePath = `${safeFolder}/${safeFileName}`;
    const fullPath = pathMod.resolve(uploadsRoot, relativePath);

    if (!fullPath.startsWith(uploadsRoot + pathMod.sep)) {
      return { url: '', path: '', error: 'Percorso file non valido' };
    }

    let buffer: Buffer;
    if (typeof fileOrBase64 === 'string' && fileOrBase64.startsWith('data:')) {
      const base64Data = fileOrBase64.split(';base64,')[1] || '';
      buffer = Buffer.from(base64Data, 'base64');
    } else if (typeof fileOrBase64 === 'string') {
      buffer = Buffer.from(fileOrBase64, 'utf-8');
    } else if (Buffer.isBuffer(fileOrBase64)) {
      buffer = fileOrBase64;
    } else if (typeof File !== 'undefined' && fileOrBase64 instanceof File) {
      buffer = Buffer.from(await fileOrBase64.arrayBuffer());
    } else {
      return { url: '', path: '', error: 'Formato file non supportato' };
    }

    await fs.mkdir(pathMod.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buffer);

    return {
      url: `/api/storage/file/${relativePath}`,
      path: relativePath,
    };
  } catch (error: any) {
    console.error('Error uploading file to local VPS storage:', error);
    return { url: '', path: '', error: error?.message || 'Upload failed' };
  }
}
