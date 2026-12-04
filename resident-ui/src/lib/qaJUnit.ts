import { spawnSync } from "node:child_process";
import path from "node:path";

export interface JUnitReport {
  available: boolean;
  file_modified_at?: string;
  total?: number;
  passed?: number;
  failed?: number;
  errors?: number;
  skipped?: number;
}

/** Read the opt-in local JUnit report without exposing testcase output. */
export function readJUnitReport(dataDir: string): JUnitReport {
  const result = spawnSync("python3", [path.join(process.cwd(), "scripts", "read-junit.py"), dataDir], {
    encoding: "utf-8",
    timeout: 5000,
    maxBuffer: 64 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Lectura de JUnit fallida: ${result.error?.message || result.stderr.trim() || `salida ${result.status}`}`);
  }
  return JSON.parse(result.stdout) as JUnitReport;
}
