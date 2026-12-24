import browser from "@inglorious/eslint-config/browser"
import typescript from "@inglorious/eslint-config/typescript"

export default [
  { ignores: ["dist*/**", ".agents/**", "graphify-out/**"] },
  ...browser,
  ...typescript,
  {
    rules: {
      "no-magic-numbers": "off",
      "@typescript-eslint/no-magic-numbers": "off",
    },
  },
]
