import { redirect } from "next/navigation";
import { Button } from "@sightform/ui";
import { Shell } from "@/components/shell";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await currentSession();
  if (session) redirect("/agents");
  const { error } = await searchParams;
  const org = await (await getStore()).org.get();

  return (
    <Shell user={null} orgName={org?.name ?? "Sightform"}>
      <p className="text-[13px] text-lg-muted">Sightform Agent Platform</p>
      <h1 className="lg-title mt-1">Sign in</h1>
      <p className="lg-subtitle mt-1">{process.env.AUTH_PROVIDER === "oidc" ? "Your identity provider signs you in." : "Email and password for this install."}</p>
      {error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px] text-lg-ink">Email or password is wrong.</p> : null}
      {process.env.AUTH_PROVIDER === "oidc" ? (
        <p className="mt-6">
          <Button asChild variant="black">
            <a href="/api/auth/login">Sign in with SSO</a>
          </Button>
        </p>
      ) : (
      <form method="post" action="/api/auth/login" className="sf-plate mt-6 grid max-w-md gap-4 p-5">
        <div className="grid gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="username" required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        <Button type="submit" variant="black">
          Sign in
        </Button>
      </form>
      )}
    </Shell>
  );
}
