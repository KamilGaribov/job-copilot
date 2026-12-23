import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PasteJobForm } from "./form";

export default function PasteJobPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Paste a job</h1>
        <p className="text-sm text-muted-foreground">
          For postings you find yourself on sites the app never collects from: JustJoin.it, Djinni (beyond its RSS feed),
          LinkedIn, Proxify.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Posting</CardTitle>
          <CardDescription>
            Only the text you paste is used. The link is stored so you can find the posting again and to spot duplicates;
            the app never opens it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PasteJobForm />
        </CardContent>
      </Card>
    </div>
  );
}
