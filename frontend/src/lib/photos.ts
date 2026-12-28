import exifr from "exifr";

export interface Shot {
  blob: Blob;
  at: number;
}

const MAX_EDGE = 2000;

/** Draw onto a canvas and back: smaller, upright, and without location or other metadata. */
export async function shrink(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The photo couldn't be prepared."))), "image/jpeg", 0.9),
  );
}

/** A photo from the gallery, with the time it was taken. */
export async function fromFile(file: File): Promise<Shot> {
  let at = file.lastModified;
  try {
    const exif = await exifr.parse(file, ["DateTimeOriginal"]);
    if (exif?.DateTimeOriginal instanceof Date) at = exif.DateTimeOriginal.getTime();
  } catch {
    // No metadata: the file's own date will do.
  }
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const blob = await shrink(image, image.width, image.height);
    image.close();
    return { blob, at };
  } catch {
    return { blob: file, at }; // HEIC outside Safari: the server can open it
  }
}
