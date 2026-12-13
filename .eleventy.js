module.exports = function (eleventyConfig) {
  // Static (public)
  eleventyConfig.addPassthroughCopy({ "public": "/" });

  // Prevent Jekyll on GitHub Pages
  eleventyConfig.addPassthroughCopy({ "src/.nojekyll": ".nojekyll" });

  // Vendor assets
  eleventyConfig.addPassthroughCopy({
    "node_modules/bootstrap/dist/css/bootstrap.min.css": "vendor/bootstrap/bootstrap.min.css",
  });
  eleventyConfig.addPassthroughCopy({
    "node_modules/bootstrap/dist/js/bootstrap.bundle.min.js": "vendor/bootstrap/bootstrap.bundle.min.js",
  });
  eleventyConfig.addPassthroughCopy({
    "node_modules/bootstrap-icons/font/bootstrap-icons.css": "vendor/bootstrap-icons/bootstrap-icons.css",
  });
  eleventyConfig.addPassthroughCopy({
    "node_modules/bootstrap-icons/font/fonts": "vendor/bootstrap-icons/fonts",
  });

  // Leaflet (BSD-2-Clause): le mappe del diario
  eleventyConfig.addPassthroughCopy({ "node_modules/leaflet/dist/leaflet.js": "vendor/leaflet/leaflet.js" });
  eleventyConfig.addPassthroughCopy({ "node_modules/leaflet/dist/leaflet.css": "vendor/leaflet/leaflet.css" });

  // Self-hosted ONNX Runtime Web (MIT), WASM backend only: runs BirdNET V3.0, its geomodel and BirdBox
  for (const file of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
    eleventyConfig.addPassthroughCopy({
      [`node_modules/onnxruntime-web/dist/${file}`]: `vendor/onnxruntime-web/${file}`,
    });
  }

  // BirdNET V3.0, its geomodel and BirdBox, fetched and verified by scripts/fetch-models.mjs (npm run fetch-models)
  // BirdBox (AGPL-3.0) is left out of this app: only BirdNET+ V3.0 (Apache-2.0), the geomodel and the sample
  for (const dir of ["v3", "geo", "sample"]) eleventyConfig.addPassthroughCopy({ [`_models/dist/${dir}`]: `models/${dir}` });
  eleventyConfig.addPassthroughCopy({ "_models/dist/manifest.json": "models/manifest.json" });

  return {
    pathPrefix: process.env.PATH_PREFIX || "/diario-canti/",
    dir: { input: "src", includes: "_includes", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk", "html"]
  };
};
