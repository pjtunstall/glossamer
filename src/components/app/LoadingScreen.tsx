"use client";

import { BrandMark } from "@/components/BrandMark";

export function LoadingScreen() {
  return (
    <div className="app">
      <header className="site-header">
        <h1 className="brand">
          <BrandMark className="brand__mark" />
          <span>Glossamer</span>
        </h1>
      </header>
      <p className="field__hint" style={{ padding: "1.5rem" }}>
        Loading saved texts…
      </p>
    </div>
  );
}
