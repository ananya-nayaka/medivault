import { Html5Qrcode } from 'html5-qrcode';

async function scanWithCanvasFallback(
  file: File,
  tryScan: (candidate: File) => Promise<string>,
): Promise<string> {
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image file.'));
      el.src = imgUrl;
    });

    const regions: Array<{ sx: number; sy: number; sw: number; sh: number; pad: number }> = [
      // 1. Full image with generous white quiet-zone padding
      { sx: 0, sy: 0, sw: img.width, sh: img.height, pad: 48 },
      // 2. Right half crop (useful when scanning a full MediVault Health Card screenshot)
      { sx: Math.floor(img.width * 0.45), sy: 0, sw: Math.ceil(img.width * 0.55), sh: img.height, pad: 40 },
      // 3. Center square crop
      {
        sx: Math.floor(img.width * 0.2),
        sy: Math.floor(img.height * 0.15),
        sw: Math.ceil(img.width * 0.6),
        sh: Math.ceil(img.height * 0.7),
        pad: 40,
      },
    ];

    for (const r of regions) {
      if (r.sw < 40 || r.sh < 40) continue;
      const scale = Math.max(1, Math.min(3, Math.ceil(640 / Math.max(r.sw, r.sh))));
      const canvas = document.createElement('canvas');
      canvas.width = r.sw * scale + r.pad * 2;
      canvas.height = r.sh * scale + r.pad * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, r.pad, r.pad, r.sw * scale, r.sh * scale);

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) continue;
      try {
        return await tryScan(new File([blob], 'qr-normalized.png', { type: 'image/png' }));
      } catch {
        // try next crop/padding pass
      }
    }
    throw new Error('Could not detect a readable QR code in this image. Upload the downloaded QR PNG or paste the Token / Patient ID.');
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export async function decodeQrFromImageFile(file: File, hostId: string): Promise<string> {
  const host = document.getElementById(hostId);
  if (host) {
    host.innerHTML = '';
    host.className = 'fixed -left-[9999px] top-0 w-72 h-72 opacity-0 pointer-events-none';
  }

  const runSingleScan = async (candidate: File): Promise<string> => {
    const scanner = new Html5Qrcode(hostId, false);
    try {
      return await scanner.scanFile(candidate, false);
    } finally {
      try {
        scanner.clear();
      } catch {
        // ignore clear errors when scan failed before canvas attach
      }
    }
  };

  try {
    return await runSingleScan(file);
  } catch {
    return await scanWithCanvasFallback(file, runSingleScan);
  }
}
