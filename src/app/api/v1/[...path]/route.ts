import { after } from "next/server";
import { createDispatcher } from "@/server/api/router";
import { routes } from "@/server/api/routes";

const dispatch = createDispatcher(routes, "/api/v1", after);

export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
export const DELETE = dispatch;
