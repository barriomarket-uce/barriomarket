# java-parent

Installs the parent POM (`pom.xml` of the root) in the local Maven repository, once and before the shared libraries.
Nx builds the libraries at the same time: when each one installed the parent with `-am`, they wrote the same
`maven-metadata-local.xml` and one of them could read it empty (`Failed to install metadata`).

It is a folder of its own, and not a `project.json` in the root, because that project would contain the whole repository:
any change, also in the documentation, would affect every Java service.
