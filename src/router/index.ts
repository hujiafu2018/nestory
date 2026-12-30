import { createRouter, createWebHashHistory, createWebHistory } from "vue-router";
import { pages, redirects, detailRoutes } from "../../routes.mjs";
import { demoMode } from "../deployment";

// App.vue remains the shared shell in this iteration. Its existing business
// components are selected from the route, without duplicating the shell.
const shellRoute = { render: () => null };
export const router = createRouter({
  history: demoMode
    ? createWebHashHistory(import.meta.env.BASE_URL + location.search)
    : createWebHistory(import.meta.env.BASE_URL),
  sensitive: true,
  routes: [
    ...pages.map(({ path }) => ({ path, component: shellRoute })),
    ...detailRoutes.map(path => ({ path, component: shellRoute })),
    ...Object.entries(redirects).map(([path, redirect]) => ({ path, redirect })),
    { path: "/:pathMatch(.*)*", redirect: "/overview" },
  ],
});
