"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

function LoginContent() {
  const searchParams = useSearchParams();
  const errorCode = searchParams.get("error");
  const error = errorCode === "access_denied"
    ? "El acceso fue cancelado por el proveedor de identidad."
    : errorCode === "authentication_failed"
      ? "No se pudo validar la sesión. Inténtalo de nuevo o contacta al administrador."
      : null;
  const returnTo = searchParams.get("returnTo");
  const loginUrl = returnTo
    ? `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`
    : "/api/auth/login";

  return (
    <main className="flex min-h-full items-center justify-center">
      <section className="w-full max-w-md space-y-5 rounded-xl border border-zinc-700 bg-zinc-900 p-8">
        <h1 className="text-2xl font-bold">Iniciar sesión</h1>
        <p className="text-sm text-zinc-300">
          Resident UI requiere una identidad autorizada para consultar el espacio de trabajo.
        </p>
        <a
          href={loginUrl}
          className="block w-full rounded-lg bg-green-600 px-4 py-2 text-center font-semibold text-white hover:bg-green-500"
        >
          Continuar con el proveedor de identidad
        </a>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <p className="text-xs text-zinc-500">
          Si no puedes acceder, solicita a un administrador que verifique tu rol y el alcance del proyecto.
        </p>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="flex min-h-full items-center justify-center">Cargando…</main>}>
      <LoginContent />
    </Suspense>
  );
}
