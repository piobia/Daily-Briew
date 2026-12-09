// Wspólne funkcje skryptów. Działają na Windowsie (PowerShell, cmd) i Linuksie/macOS bez WSL.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const isWin = process.platform === "win32";

/** Uruchamia gcloud. Na Windowsie gcloud to gcloud.cmd, więc potrzebna jest powłoka. */
export function gcloud(args, { input, allowFail = false, quiet = false } = {}) {
  const quoted = isWin ? args.map((a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args;
  // Na Windowsie jedno polecenie jako tekst (argumenty zacytowane wyżej): przekazanie tablicy
  // argumentów razem z shell: true jest w Node przestarzałe (DEP0190).
  const res = spawnSync(isWin ? `gcloud ${quoted.join(" ")}` : "gcloud", isWin ? [] : args, {
    shell: isWin,
    input,
    encoding: "utf8",
    stdio: [input === undefined ? "inherit" : "pipe", quiet ? "pipe" : "inherit", "pipe"],
  });
  if (res.error) {
    console.error("Nie znaleziono polecenia gcloud. Zainstaluj Google Cloud CLI: https://cloud.google.com/sdk/docs/install");
    process.exit(1);
  }
  if (res.status !== 0 && !allowFail) {
    console.error(res.stderr);
    console.error(`Polecenie nie powiodło się: gcloud ${args.join(" ")}`);
    process.exit(res.status ?? 1);
  }
  return { ok: res.status === 0, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

export function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

export function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Nie pokazuje wpisywanych znaków (sekrety).
      rl._writeToOutput = (s) => {
        if (s.includes(question)) process.stdout.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

/** Czyta wartość z infra/terraform.tfvars (proste `klucz = "wartość"`). */
export function tfvar(name) {
  if (!existsSync("infra/terraform.tfvars")) return undefined;
  const m = readFileSync("infra/terraform.tfvars", "utf8").match(new RegExp(`^\\s*${name}\\s*=\\s*"([^"]*)"`, "m"));
  return m?.[1];
}
