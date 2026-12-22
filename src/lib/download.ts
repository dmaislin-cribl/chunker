// 1.3.133: one way to save a file from the app (it had eight copies). A temporary link to a Blob, clicked,
// then freed once the browser has had time to start the download.
export function saveFile(name: string, content: BlobPart | BlobPart[], type: string, keepMs = 10_000): void {
  const url = URL.createObjectURL(new Blob(Array.isArray(content) ? content : [content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), keepMs);
}
