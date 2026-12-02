"use client";

import { useEffect, useState } from "react";

type CurtainPhase = "opening" | "closing";

export function useCurtainStep(index: number, name: string) {
  const [displayedStep, setDisplayedStep] = useState({ index, name });
  const [phase, setPhase] = useState<CurtainPhase>("opening");

  useEffect(() => {
    if (displayedStep.index === index && displayedStep.name === name) return;

    setPhase("closing");
    const timeoutId = window.setTimeout(() => {
      setDisplayedStep({ index, name });
      setPhase("opening");
    }, 220);

    return () => window.clearTimeout(timeoutId);
  }, [displayedStep.index, displayedStep.name, index, name]);

  return { displayedStep, phase };
}
