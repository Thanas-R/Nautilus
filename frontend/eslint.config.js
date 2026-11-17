import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Small constants and helpers live beside their components on purpose, so
      // the project keeps one file per feature instead of a file per symbol.
      "react-refresh/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
          allowExportNames: [
            "DEFAULT_THEMES",
            "CARD_COLORS",
            "PALETTE_COLORS",
            "buttonVariants",
            "toast",
            "CARD_ICONS",
            "ICON_CHOICES",
            "resolveCardIcon",
            "iconForTitle",
          ],
        },
      ],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
);
