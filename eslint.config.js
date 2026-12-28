import tseslint from "typescript-eslint";
export default [
  { ignores: ["**/dist/**", "node_modules/**", "apps/playground/dist/**"] },
  ...tseslint.configs.recommended,
  { rules: { "@typescript-eslint/no-explicit-any": "off" } },
];
