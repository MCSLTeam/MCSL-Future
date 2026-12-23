export interface InstanceSettingsMeta {
  type?: string;
  category?: string;
  mc_version?: string | null;
  loader_version?: string | null;
  core_path?: string | null;
  jvm_args?: string | null;
  run_command?: string | null;
  program?: string | null;
  cwd?: string | null;
}

export interface StartPayload {
  program: string;
  args: string[];
  cwd?: string;
}

function splitArgs(raw: string): string[] {
  return raw.trim() ? raw.trim().split(/\s+/) : [];
}

/**
 * Derive daemon `mcsl.instance.start` payload from persisted instance settings
 * so clicking Start never falls back to a bogus `cat` executable.
 */
export function buildInstanceStartPayload(meta?: InstanceSettingsMeta | null): StartPayload {
  if (!meta) {
    return { program: "java", args: [] };
  }

  const cwd = meta.cwd?.trim() || undefined;
  const program = meta.program?.trim() || "";
  const corePath = meta.core_path?.trim() || "";
  const jvmArgs = splitArgs(meta.jvm_args ?? "");
  const runCmd = splitArgs(meta.run_command ?? "");

  if (program) {
    if (corePath && !meta.run_command?.trim()) {
      return {
        program,
        args: [...jvmArgs, "-jar", corePath, "nogui"],
        cwd,
      };
    }
    return {
      program,
      args: [...jvmArgs, ...runCmd],
      cwd,
    };
  }

  if (runCmd.length > 0) {
    return {
      program: runCmd[0],
      args: runCmd.slice(1),
      cwd,
    };
  }

  if (corePath && corePath.toLowerCase().endsWith(".jar")) {
    return {
      program: "java",
      args: [...jvmArgs, "-jar", corePath, "nogui"],
      cwd,
    };
  }

  return {
    program: corePath || "java",
    args: jvmArgs,
    cwd,
  };
}
