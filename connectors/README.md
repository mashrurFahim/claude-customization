# Connectors

Custom connectors (MCP servers) that give Claude new tools. None yet.

Each connector gets its own folder here:

```
connectors/
└── <name>/
    ├── README.md     what it does, how to install and configure it
    ├── server code   (for example server.py or src/)
    └── .mcp.json     example config for Claude Code / the desktop app
```

A connector that only makes sense with one plugin can instead be bundled inside that plugin (`plugins/<name>/.mcp.json`).
