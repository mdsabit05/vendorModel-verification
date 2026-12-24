import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fingerprint } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/services/api";

export default function Login() {
  const qc = useQueryClient();
  const { data: boot } = useQuery({ queryKey: ["bootstrap"], queryFn: api.auth.bootstrap });
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [name, setName] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [wantsSignUp, setWantsSignUp] = useState(false);
  const firstRun = !!boot?.needsAdmin;
  const create = firstRun || wantsSignUp;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { create ? await api.auth.signUp(email, password, name || (firstRun ? "Administrator" : email.split("@")[0])) : await api.auth.signIn(email, password); await qc.invalidateQueries({ queryKey: ["session"] }); }
    catch (x: any) { setErr(x.message || "Sign-in failed"); } finally { setBusy(false); }
  };
  return (
    <div className="grid h-full place-items-center px-6">
      <form onSubmit={submit} className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3"><Fingerprint className="text-accent" size={28} /><div><h1 className="text-lg font-semibold tracking-tight">Vendor Verification</h1><p className="text-xs text-ink-3">Independent model verification reports</p></div></div>
        <div className="space-y-4 rounded-card border border-line bg-surface p-6">
          <h2 className="text-sm font-semibold">{firstRun ? "Create the administrator account" : create ? "Create an account" : "Sign in"}</h2>
          {firstRun && <p className="text-xs text-ink-2">First run: this account becomes the administrator who runs verifications and publishes reports. Later sign-ups can only read published reports.</p>}
          {create && !firstRun && <p className="text-xs text-ink-2">Accounts can read published verification reports.</p>}
          {create && <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></Field>
          <Field label="Password" hint={create ? "At least 12 characters." : undefined}><Input type="password" required minLength={create ? 12 : 1} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={create ? "new-password" : "current-password"} /></Field>
          {err && <p role="alert" className="text-xs text-bad">{err}</p>}
          <Button variant="primary" className="w-full" disabled={busy}>{busy ? "Working…" : create ? "Create account" : "Sign in"}</Button>
          {!firstRun && <p className="text-center text-xs text-ink-3">{create ? "Already have an account?" : "New here?"} <button type="button" className="cursor-pointer text-accent hover:underline" onClick={() => { setWantsSignUp(!wantsSignUp); setErr(""); }}>{create ? "Sign in" : "Create an account"}</button></p>}
        </div>
      </form>
    </div>
  );
}
