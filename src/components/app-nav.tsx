import Link from "next/link";

// Routes are added here as each milestone ships its page.
const NAV_ITEMS = [
  { href: "/", label: "Dashboard" },
  { href: "/jobs", label: "Jobs" },
  { href: "/jobs/new", label: "Paste a job" },
  { href: "/tracker", label: "Tracker" },
  { href: "/costs", label: "Costs" },
  { href: "/evals", label: "Evals" },
  { href: "/profile", label: "Profile" },
] as const;

export function AppNav() {
  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-8 px-6">
        <Link href="/" className="font-semibold tracking-tight">
          Job Copilot
        </Link>
        <nav className="flex items-center gap-5 text-sm text-muted-foreground">
          {NAV_ITEMS.map((item) => (
            <Link key={item.href} href={item.href} className="transition-colors hover:text-foreground">
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
