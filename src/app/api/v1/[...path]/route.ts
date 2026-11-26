import { createDispatcher } from "@/server/api/router";
import { routes } from "@/server/api/routes";

const dispatch = createDispatcher(routes);

export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
export const DELETE = dispatch;
