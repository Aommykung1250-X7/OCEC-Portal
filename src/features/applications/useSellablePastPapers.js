import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  filterSelectablePastPapers,
  normalizeRegistrationRoundType,
  normalizeSaleAcademicYear,
} from "../../../shared/pastPapers.js";

/**
 * Load ONLY the sellable past papers for a specific registration (year, roundType)
 * directly from GET /api/past-papers/sellable when connected to the backend.
 *
 * Guarantees:
 * - Public registration flows never rely on an internal full catalog dump.
 * - Loading and error states NEVER pretend there are 0 sellable papers.
 * - Callers can retry on failure without losing any form state.
 */
export function useSellablePastPapers({
  year = "",
  roundType = "HEAT",
  backendEnabled = false,
  catalogRevision = 1,
  fallbackCatalog = [],
  fallbackSaleSettings = [],
} = {}) {
  const normalizedYear = normalizeSaleAcademicYear(year);
  const normalizedRound = normalizeRegistrationRoundType(roundType) || "HEAT";
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestSeq = useRef(0);

  const demoPapers = useMemo(
    () => (
      backendEnabled
        ? []
        : filterSelectablePastPapers(fallbackCatalog, {
          saleSettings: fallbackSaleSettings,
          year: normalizedYear,
          roundType: normalizedRound,
        })
    ),
    [backendEnabled, fallbackCatalog, fallbackSaleSettings, normalizedYear, normalizedRound],
  );

  const [state, setState] = useState(() => (
    !backendEnabled
      ? { status: "ready", papers: demoPapers, error: "", scopeKey: `${normalizedYear}::${normalizedRound}` }
      : !normalizedYear
        ? { status: "ready", papers: [], error: "", scopeKey: "" }
        : { status: "loading", papers: [], error: "", scopeKey: `${normalizedYear}::${normalizedRound}` }
  ));

  const reload = useCallback(() => {
    setReloadNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!backendEnabled) {
      setState({
        status: "ready",
        papers: demoPapers,
        error: "",
        scopeKey: `${normalizedYear}::${normalizedRound}`,
      });
      return undefined;
    }
    if (!normalizedYear) {
      setState({ status: "ready", papers: [], error: "", scopeKey: "" });
      return undefined;
    }

    const scopeKey = `${normalizedYear}::${normalizedRound}`;
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setState((current) => ({
      status: "loading",
      papers: current.scopeKey === scopeKey ? current.papers : [],
      error: "",
      scopeKey,
    }));

    const params = new URLSearchParams({
      year: normalizedYear,
      roundType: normalizedRound,
    });
    fetch(`/api/past-papers/sellable?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(body.papers)) {
          throw new Error(body.error || "ไม่สามารถโหลดรายการข้อสอบเก่าที่เปิดขายได้ กรุณาลองใหม่อีกครั้ง");
        }
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        setState({
          status: "ready",
          papers: body.papers,
          error: "",
          scopeKey,
        });
      })
      .catch((error) => {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        setState((current) => ({
          status: "error",
          papers: current.scopeKey === scopeKey ? current.papers : [],
          error: error?.message || "ไม่สามารถโหลดรายการข้อสอบเก่าที่เปิดขายได้ กรุณาลองใหม่อีกครั้ง",
          scopeKey,
        }));
      });

    return () => controller.abort();
  }, [backendEnabled, normalizedYear, normalizedRound, catalogRevision, reloadNonce, demoPapers]);

  return {
    status: state.status,
    papers: state.papers,
    error: state.error,
    loading: state.status === "loading",
    failed: state.status === "error",
    ready: state.status === "ready",
    reload,
  };
}
