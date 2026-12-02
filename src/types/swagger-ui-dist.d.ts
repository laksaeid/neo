declare module "swagger-ui-dist/swagger-ui.css";
declare module "swagger-ui-dist/swagger-ui-bundle.js" {
  type SwaggerInit = (config: Record<string, unknown>) => unknown;
  const SwaggerUIBundle: SwaggerInit & { default?: SwaggerInit };
  export default SwaggerUIBundle;
}
