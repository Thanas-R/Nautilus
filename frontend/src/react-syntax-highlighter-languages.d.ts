/**
 * `@types/react-syntax-highlighter` types the main entry points but not the
 * per-language modules. The light Prism build only ships the languages we
 * register, so this wildcard keeps those imports typed.
 */
declare module "react-syntax-highlighter/dist/esm/languages/prism/*" {
  const language: unknown;
  export default language;
}
