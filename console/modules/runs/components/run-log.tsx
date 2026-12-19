"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { apiPath } from "@/lib/factory/client";

import classes from "./runs.module.css";

const CAP = 200_000;

/** Appends a chunk and keeps the newest CAP characters. */
export function appendLog(current: string, chunk: string, cap = CAP): string {
  const next = current + chunk;
  return next.length > cap ? next.slice(next.length - cap) : next;
}

type LogState = "connecting" | "streaming" | "ended" | "error";

export function RunLog({ run }: { run: string }) {
  const t = useTranslations("Runs");
  const [text, setText] = useState("");
  const [state, setState] = useState<LogState>("connecting");

  useEffect(() => {
    const source = new EventSource(
      apiPath(`runs/${encodeURIComponent(run)}/log`),
    );
    source.onopen = () => setState("streaming");
    source.onmessage = (message: MessageEvent<string>) => {
      try {
        const chunk: unknown = JSON.parse(message.data);
        if (typeof chunk === "string")
          setText((current) => appendLog(current, chunk));
      } catch {
        // Ignore a malformed chunk.
      }
    };
    source.addEventListener("end", () => {
      setState("ended");
      source.close();
    });
    source.onerror = () => {
      setState((current) => (current === "ended" ? current : "error"));
      source.close();
    };
    return () => source.close();
  }, [run]);

  return (
    <>
      <p className={classes["log-state"]} role="status">
        {t(`log_${state}`)}
      </p>
      {/* Logs are untrusted: they render as text inside a <pre>, never as HTML. */}
      <pre
        className={classes.log}
        data-empty={text ? undefined : true}
        aria-label={t("log")}
        tabIndex={0}
      >
        {text || t("logEmpty")}
      </pre>
    </>
  );
}
