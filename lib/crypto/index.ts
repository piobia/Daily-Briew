import { getConfig } from "../config";
import { gcpKms, localKms, type Kms } from "./kms";

let kms: Kms | null = null;
export function getKms(): Kms {
  if (!kms) {
    const cfg = getConfig();
    kms = cfg.localKmsKey ? localKms(Buffer.from(cfg.localKmsKey, "base64")) : gcpKms(cfg.kmsKeyName);
  }
  return kms;
}
export function setKmsForTests(k: Kms | null) {
  kms = k;
}
