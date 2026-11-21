import { AUTH_KINDS, type AuthDraft } from "@/lib/auth";

export function AuthForm({
  value,
  onChange,
}: {
  value: AuthDraft;
  onChange: (value: AuthDraft) => void;
}) {
  const update = (patch: Partial<AuthDraft>) =>
    onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
          Auth type
        </span>
        <select
          value={value.type}
          onChange={(event) =>
            update({ type: event.target.value as AuthDraft["type"] })
          }
          aria-label="Auth type"
          className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[12px] outline-none focus:border-[var(--accent)]"
        >
          {AUTH_KINDS.map((kind) => (
            <option key={kind.id} value={kind.id}>
              {kind.label}
            </option>
          ))}
        </select>
      </label>

      {value.type === "inherit" ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-2.5 py-2 text-[10px] leading-4 text-[var(--text-faint)]">
          Use the nearest auth configured on a folder, or the collection auth.
        </p>
      ) : null}

      {value.type === "none" ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-2.5 py-2 text-[10px] leading-4 text-[var(--text-faint)]">
          No auth header or query parameter will be attached.
        </p>
      ) : null}

      {value.type === "basic" ? (
        <>
          <AuthField
            label="Username"
            value={value.username}
            onChange={(username) => update({ username })}
            placeholder="username"
          />
          <AuthField
            label="Password"
            value={value.password}
            onChange={(password) => update({ password })}
            placeholder="password"
            password
          />
        </>
      ) : null}

      {value.type === "bearer" ? (
        <AuthField
          label="Token"
          value={value.token}
          onChange={(token) => update({ token })}
          placeholder="{{token}}"
          mono
        />
      ) : null}

      {value.type === "apiKey" ? (
        <>
          <AuthField
            label="Key"
            value={value.key}
            onChange={(key) => update({ key })}
            placeholder="X-API-Key"
            mono
          />
          <AuthField
            label="Value"
            value={value.value}
            onChange={(nextValue) => update({ value: nextValue })}
            placeholder="{{apiKey}}"
            mono
          />
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Add to
            </span>
            <select
              value={value.in}
              onChange={(event) =>
                update({ in: event.target.value as AuthDraft["in"] })
              }
              aria-label="API key location"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[12px] outline-none focus:border-[var(--accent)]"
            >
              <option value="header">Header</option>
              <option value="query">Query parameter</option>
            </select>
          </label>
        </>
      ) : null}
    </div>
  );
}

function AuthField({
  label,
  value,
  onChange,
  placeholder,
  password = false,
  mono = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  password?: boolean;
  mono?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
        {label}
      </span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        type={password ? "password" : "text"}
        className={`h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-[12px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] ${
          mono ? "font-mono" : ""
        }`}
      />
    </label>
  );
}
