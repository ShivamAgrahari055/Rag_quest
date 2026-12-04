import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DATA_DIR, SQLITE_DB } from "./config.ts";

const execFileAsync = promisify(execFile);
const DATASET_REPO = "https://github.com/Application-Club-MNNIT/mwi_dataset.git";

let ensurePromise: Promise<void> | null = null;

export async function ensureDataset(): Promise<void> {
  if (fs.existsSync(SQLITE_DB)) {
    return;
  }
  if (!ensurePromise) {
    ensurePromise = (async () => {
      try {
        fs.mkdirSync(path.dirname(DATA_DIR), { recursive: true });
        await execFileAsync("git", ["clone", "--depth", "1", DATASET_REPO, DATA_DIR]);
      } finally {
        ensurePromise = null;
      }
    })();
  }
  await ensurePromise;
}
