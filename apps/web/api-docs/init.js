/* global SwaggerUIBundle, SwaggerUIStandalonePreset */
import { withoutGatewayHeaders } from './gateway-headers.js';

const response = await fetch('/docs/api/specs.json');
const urls = await response.json();

SwaggerUIBundle({
  dom_id: '#swagger-ui',
  urls,
  layout: 'StandaloneLayout',
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
  plugins: [
    () => ({
      // The logo of the top bar brings a <style> of its own, which the CSP blocks
      components: { Logo: () => null },
      statePlugins: {
        spec: { wrapActions: { updateJsonSpec: (update) => (spec) => update(withoutGatewayHeaders(spec)) } },
      },
    }),
  ],
  deepLinking: true,
  // The token stays in the memory of the page, and no document goes to the validator of swagger.io
  persistAuthorization: false,
  validatorUrl: null,
});
