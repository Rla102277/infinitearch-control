import { createFileRoute, redirect } from "@tanstack/react-router";

const redirectHomeToFactory = () => {
  throw redirect({ to: "/factory", replace: true });
};

export const Route = createFileRoute("/_chat/")({
  beforeLoad: redirectHomeToFactory,
});
