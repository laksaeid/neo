"use client";

import React, { useEffect, useRef } from "react";
import "swagger-ui-dist/swagger-ui.css";

export function SwaggerViewer({ specUrl }: { specUrl: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const mount = async () => {
      const mod = await import("swagger-ui-dist/swagger-ui-bundle.js");
      if (cancelled || !containerRef.current) return;
      const SwaggerUIBundle = mod.default?.default ?? mod.default ?? mod;
      if (typeof SwaggerUIBundle === "function") {
        SwaggerUIBundle({
          domNode: containerRef.current,
          url: specUrl,
          deepLinking: true,
          persistAuthorization: true,
          displayRequestDuration: true,
          docExpansion: "list",
          filter: true,
        });
      }
    };
    void mount();
    return () => {
      cancelled = true;
    };
  }, [specUrl]);

  return (
    <div
      dir="ltr"
      className="overflow-hidden rounded-xl border border-border bg-white p-2 text-slate-900 shadow-lg sm:p-4"
    >
      <div ref={containerRef} />
    </div>
  );
}
