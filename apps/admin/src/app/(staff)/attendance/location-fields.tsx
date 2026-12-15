"use client";

import { useEffect, useRef } from "react";

/**
 * Hidden `lat`, `lng` and `accuracy` fields, filled from the phone's location when it can be read. The
 * position only travels in the form that is posted: never in an address and never in a log.
 */
export function LocationFields() {
  const lat = useRef<HTMLInputElement>(null);
  const lng = useRef<HTMLInputElement>(null);
  const accuracy = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (lat.current) lat.current.value = String(position.coords.latitude);
        if (lng.current) lng.current.value = String(position.coords.longitude);
        if (accuracy.current) accuracy.current.value = String(Math.round(position.coords.accuracy));
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }, []);
  return (
    <>
      <input ref={lat} type="hidden" name="lat" defaultValue="" />
      <input ref={lng} type="hidden" name="lng" defaultValue="" />
      <input ref={accuracy} type="hidden" name="accuracy" defaultValue="" />
    </>
  );
}
