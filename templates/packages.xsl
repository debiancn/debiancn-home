<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0"
                xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
                exclude-result-prefixes=""
>
  <xsl:import href="framework.xsl" />

  <!-- The repository server wraps this fragment with repo-header.html and
       repo-footer.html, exactly like the autoindex pages. -->
  <xsl:template match="/fragment">
    <xsl:apply-templates select="node()" />
  </xsl:template>
</xsl:stylesheet>
