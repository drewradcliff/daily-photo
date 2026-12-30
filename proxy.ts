import { clerkMiddleware } from "@clerk/nextjs/server";

export default clerkMiddleware(async (auth, request) => {
  // Image requests check the Clerk session in the handler and return HTTP errors.
  if (!request.nextUrl.pathname.startsWith("/api/images/"))
    await auth.protect();
});

export const config = {
  // The display and guest routes handle their own bearer credentials, independently of Clerk.
  matcher: [
    "/((?!api/photo/|api/guest-(?:upload|album)(?:/|$)|(?:upload|album)(?:/|$)|.+\\.[\\w]+$|_next).*)",
    "/",
    "/api/images/:path*",
  ],
};
