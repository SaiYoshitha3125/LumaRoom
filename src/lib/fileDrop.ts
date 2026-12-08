// Recursively extracts File objects from drag-and-drop DataTransfer items,
// including nested folders via the FileSystemEntry API (`webkitGetAsEntry`).

async function readAllDirectoryEntries(
  dirEntry: FileSystemDirectoryEntry
): Promise<FileSystemEntry[]> {
  const reader = dirEntry.createReader();
  const allEntries: FileSystemEntry[] = [];

  // readEntries() returns results in batches (commonly 100 at a time)
  // until an empty array signals completion.
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    allEntries.push(...batch);
  }
  return allEntries;
}

async function traverseEntry(
  entry: FileSystemEntry,
  outFiles: File[]
): Promise<void> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    outFiles.push(file);
  } else if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry);
    for (const child of children) {
      await traverseEntry(child, outFiles);
    }
  }
}

export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: FileSystemEntry[] = [];

  for (const item of items) {
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const collected: File[] = [];
    for (const entry of entries) {
      await traverseEntry(entry, collected);
    }
    return collected;
  }

  return Array.from(dataTransfer.files ?? []);
}
