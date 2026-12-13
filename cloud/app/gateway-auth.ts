import { headers } from "next/headers";
import { redirect } from "next/navigation";

export type GatewayUser = {
  userId: string;
  displayName: string;
  email: string;
  fullName: string | null;
};

const PERCENT_ENCODED_UTF8 = "percent-encoded-utf-8";
const SIGN_IN_PATH = "/signin";
const SIGN_OUT_PATH = "/signout";
const CALLBACK_PATH = "/callback";

export async function getGatewayUser(): Promise<GatewayUser | null> {
  const prefix = process.env.CRONA_AUTH_HEADER_PREFIX;
  if (!prefix || !/^[a-z0-9-]+$/i.test(prefix)) return null;
  const requestHeaders = await headers();
  const userId = requestHeaders.get(prefix + "-authenticated-user-id");
  const email = requestHeaders.get(prefix + "-authenticated-user-email");
  if (!userId || !email) return null;

  const encodedFullName = requestHeaders.get(prefix + "-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get(prefix + "-authenticated-user-full-name-encoding") === PERCENT_ENCODED_UTF8
      ? safeDecodeURIComponent(encodedFullName)
      : null;

  return {
    userId,
    displayName: fullName ?? email,
    email,
    fullName,
  };
}

export async function requireGatewayUser(
  returnTo: string,
): Promise<GatewayUser> {
  const user = await getGatewayUser();
  if (user) return user;

  redirect(gatewaySignInPath(returnTo));
}

export function gatewaySignInPath(returnTo: string): string {
  const safeReturnTo = safeRelativeReturnPath(returnTo);
  return `${SIGN_IN_PATH}?return_to=${encodeURIComponent(safeReturnTo)}`;
}

export function gatewaySignOutPath(returnTo = "/"): string {
  const safeReturnTo = safeRelativeReturnPath(returnTo);
  return `${SIGN_OUT_PATH}?return_to=${encodeURIComponent(safeReturnTo)}`;
}

function safeRelativeReturnPath(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//")) return "/";

  let url: URL;
  try {
    url = new URL(value, "https://app.local");
  } catch {
    return "/";
  }
  if (url.origin !== "https://app.local") return "/";
  if (isReservedAuthPath(url.pathname)) return "/";

  return `${url.pathname}${url.search}${url.hash}`;
}

function isReservedAuthPath(pathname: string): boolean {
  return (
    pathname === SIGN_IN_PATH ||
    pathname === SIGN_OUT_PATH ||
    pathname === CALLBACK_PATH
  );
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
