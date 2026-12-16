# Functional spec: reports page

Document ID: SPEC-01
Type: functional specification
Status: current

## SPEC-01#page-layout Page layout

The reports page shows the current month's usage table and a month picker. Owners and admins see a "Download" menu at the top right.

## SPEC-01#export-formats Export formats

Downloads reuse the export module of SVC-REPORTS, which already produces CSV and PDF. Adding a format option or a download button needs no schema change. The file name is usage-<workspace>-<yyyy-mm>.<ext>.
