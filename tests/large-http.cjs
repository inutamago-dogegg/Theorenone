if (require("./app.cjs").standalone(module)) return;
require("./large-roundtrip.cjs")(false);
