"use client";

interface UsageGuideProps {
  title: string;
  steps: string[];
}

/** Provides contextual instructions without hiding the form controls. */
export default function UsageGuide({ title, steps }: UsageGuideProps) {
  return (
    <details className="rounded-lg border border-zinc-700 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-300">
      <summary className="cursor-pointer font-semibold text-cyan-300">{title}</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
        {steps.map((step) => <li key={step}>{step}</li>)}
      </ul>
    </details>
  );
}
