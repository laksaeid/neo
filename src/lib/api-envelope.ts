import { NextResponse } from "next/server";

export function okEnvelope<T>(data: T): NextResponse {
  return NextResponse.json({ data }, { status: 200 });
}

/**
 * Always returns valid JSON with a non-null errorMessage so windscribe-tauri
 * stops API failover immediately instead of falling back to windscribe.com.
 */
export function errEnvelope(
  errorCode: number,
  errorMessage: string,
  errorDescription = "",
  httpStatus = 200,
): NextResponse {
  return NextResponse.json(
    {
      data: null,
      errorCode,
      errorMessage,
      errorDescription,
    },
    { status: httpStatus },
  );
}
