World Bosses wiki tools

build.js        Rebuilds the data pages from the mod: the eleven boss pages, Recipes, Raid-Caches, Advancements and
                Configuration, and copies the item icons to images/items. Hand-written pages are left alone.
vanilla-icons.js Renders the inventory icons of the vanilla items the pages use (images/vanilla) from the Minecraft
                client jar in ~/.gradle/caches/fabric-loom/<minecraft_version>/ (or MC_CLIENT_JAR). build.js calls it.
                Single icons for checking: node _generator/vanilla-icons.js <out dir> <item id>...
check-links.js  Checks that every link points to an existing page and heading, and that every image exists.

After changing the mod:
  1. Start the game or a server once, so run/config holds the current config and raid cache files.
  2. node _generator/build.js "<path to the world-bosses mod>"
  3. node _generator/check-links.js

Generated pages: Sylvaron, Aureon, Nekhraz, Varkhul, Morvath, Elyndra, Astrael, Shadow-King, Dragon-Mother,
Storm-Griffin, Shadow-Weaver, Recipes, Raid-Caches, Advancements, Configuration. Edit build.js for those, not the .md.
