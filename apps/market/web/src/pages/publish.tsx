import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FileUp, ShieldCheck, Upload } from "lucide-react";

import { api, MarketApiError, type Category, type ValidationReport } from "../api.ts";
import { t } from "../i18n.ts";
import {
  Button,
  Card,
  ErrorBanner,
  Field,
  Notice,
  Spinner,
  TextArea,
  TextInput,
} from "../components/ui.tsx";

export function PublishPage() {
  const [user, setUser] = useState<Awaited<ReturnType<typeof api.me>>["user"] | null>(null);
  const [checked, setChecked] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    api.me().then(({ user }) => {
      if (!user) {
        navigate("/login");
        return;
      }
      setUser(user);
      setChecked(true);
    });
    api
      .categories()
      .then(({ categories }) => setCategories(categories))
      .catch(() => setCategories([]));
  }, [navigate]);

  if (!checked) return <Spinner label="Checking session…" />;
  if (!user) return null;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50">Publish an extension</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Upload a validated <code className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-xs text-emerald-300">.mpx</code>{" "}
          package. The registry validates it against the public schema before hosting.
        </p>
      </div>
      {!user.publisher ? (
        <Notice tone="warning">
          No publisher linked yet.{" "}
          <Link to="/dashboard" className="underline">
            Link a registry publisher
          </Link>{" "}
          before publishing.
        </Notice>
      ) : null}
      <PublishForm disabled={!user.publisher} categories={categories} />
    </div>
  );
}

function PublishForm({ disabled, categories }: { disabled: boolean; categories: Category[] }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [validating, setValidating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [changelog, setChangelog] = useState("");
  const [category, setCategory] = useState("other");
  const [keywords, setKeywords] = useState("");
  const [homepage, setHomepage] = useState("");
  const [repository, setRepository] = useState("");
  const [license, setLicense] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const pick = useCallback((list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    f.arrayBuffer().then((buffer) => {
      setFile({ name: f.name, bytes: new Uint8Array(buffer) });
      setValidation(null);
      setError(null);
    });
  }, []);

  async function validate() {
    if (!file) return;
    setValidating(true);
    setError(null);
    try {
      const report = await api.validate(file.bytes, file.name);
      setValidation(report);
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setValidating(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setPublishing(true);
    setError(null);
    try {
      const plugin = await api.publish(file.bytes, file.name, {
        summary,
        description,
        changelog,
        categories: JSON.stringify([category]),
        keywords: JSON.stringify(keywords.split(",").map((k) => k.trim()).filter(Boolean)),
        homepage,
        repository,
        license,
      });
      setCreated(plugin.id);
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  }

  if (created) {
    return (
      <Card className="p-8 text-center">
        <ShieldCheck className="mx-auto mb-3 h-10 w-10 text-emerald-400" />
        <h2 className="text-lg font-semibold text-zinc-50">Published!</h2>
        <p className="mt-1 font-mono text-sm text-zinc-400">{created}</p>
        <div className="mt-5 flex justify-center gap-3">
          <Link to={`/plugins/${encodeURIComponent(created)}`}>
            <Button variant="secondary">{t("detail.viewListing")}</Button>
          </Link>
          <Link to={`/manage/${encodeURIComponent(created)}`}>
            <Button>Manage</Button>
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Card className="p-6">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pick(e.dataTransfer.files);
          }}
          onClick={() => fileInput.current?.click()}
          className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
            file ? "border-emerald-700 bg-emerald-950/20" : "border-zinc-800 hover:border-zinc-600"
          }`}
        >
          <FileUp className={`h-8 w-8 ${file ? "text-emerald-400" : "text-zinc-600"}`} />
          {file ? (
            <>
              <p className="font-mono text-sm text-emerald-300">{file.name}</p>
              <p className="text-xs text-zinc-500">
                {(file.bytes.byteLength / 1024).toFixed(1)} KB — click or drop to replace
              </p>
            </>
          ) : (
            <>
              <p className="text-sm text-zinc-300">Drop your .mpx here, or click to choose</p>
              <p className="text-xs text-zinc-600">Built with the MCSL Plugin Designer or the SDK build pipeline</p>
            </>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".mpx,application/zip"
            className="hidden"
            onChange={(e) => pick(e.target.files)}
          />
        </div>
        {file ? (
          <div className="mt-4">
            <Button type="button" variant="secondary" onClick={validate} disabled={validating}>
              <Upload className="h-4 w-4" /> {validating ? "Validating…" : "Validate package"}
            </Button>
            {validation ? (
              validation.ok ? (
                <div className="mt-3">
                  <Notice tone="success">
                    Valid! <code className="font-mono">{validation.packageId}</code> v
                    {validation.version} · targets: {validation.targets?.client ? "client " : ""}
                    {validation.targets?.daemon ? "daemon" : ""}
                  </Notice>
                </div>
              ) : (
                <div className="mt-3 space-y-1.5">
                  {validation.diagnostics.map((d, i) => (
                    <div key={i} className="rounded-md bg-red-950/40 px-3 py-2 font-mono text-xs text-red-200">
                      <span className="text-red-400">{d.code}</span> @ {d.path}: {d.message}
                    </div>
                  ))}
                </div>
              )
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card className="space-y-4 p-6">
        <Field label="Summary" hint="One-line description shown on cards">
          <TextInput value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Live server status panel" />
        </Field>
        <Field label="Description (Markdown)">
          <TextArea
            rows={6}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={"# Status Panel\n\nShows CPU, memory and instance state.\n\n## Features\n- ..."}
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Category">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-600"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Keywords" hint="comma separated">
            <TextInput value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="status, metrics, health" />
          </Field>
          <Field label="License">
            <TextInput value={license} onChange={(e) => setLicense(e.target.value)} placeholder="MIT / GPL-3.0 …" />
          </Field>
          <Field label="Homepage">
            <TextInput value={homepage} onChange={(e) => setHomepage(e.target.value)} placeholder="https://…" />
          </Field>
          <Field label="Repository">
            <TextInput value={repository} onChange={(e) => setRepository(e.target.value)} placeholder="https://github.com/…" />
          </Field>
        </div>
        <Field label="Changelog (first release)">
          <TextArea rows={2} value={changelog} onChange={(e) => setChangelog(e.target.value)} placeholder="Initial release" />
        </Field>
      </Card>

      {error ? <ErrorBanner message={error} /> : null}

      <Button type="submit" disabled={disabled || !file || publishing} className="w-full py-2.5">
        {publishing ? "Publishing…" : "Publish to registry"}
      </Button>
      {disabled ? (
        <p className="text-center text-xs text-zinc-600">
          Link a registry publisher on the dashboard first.
        </p>
      ) : null}
    </form>
  );
}
