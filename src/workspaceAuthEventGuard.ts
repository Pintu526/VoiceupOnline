export function createWorkspaceAuthEventGuard() {
  let previousUserId: string | null | undefined;
  let previousAccessToken: string | null | undefined;

  return function shouldInvalidate(
    event: string,
    session: {
      user?: { id?: string };
      access_token?: string;
    } | null
  ): boolean {
    const userId = session?.user?.id ?? null;
    const accessToken = session?.access_token ?? null;

    const identityChanged =
      previousUserId !== undefined &&
      previousUserId !== userId;

    const repeatedSignIn =
      event === "SIGNED_IN" &&
      Boolean(userId && accessToken) &&
      previousUserId === userId &&
      previousAccessToken === accessToken;

    previousUserId = userId;
    previousAccessToken = accessToken;

    return (
      identityChanged ||
      (event === "SIGNED_IN" && !repeatedSignIn) ||
      ["SIGNED_OUT", "USER_UPDATED", "PASSWORD_RECOVERY"].includes(event)
    );
  };
}