// Groups of rows into the one flat list the panel draws.

// Section headers are carried on the first row of each group rather than
// existing as rows of their own, so the cursor can never land on one.
/** @param {RowGroup[]} groups @returns {Row[]} */
export function flatten(groups) {
  var rows = []
  for (var g = 0; g < groups.length; g++) {
    var group = groups[g]
    if (!group.rows || group.rows.length === 0) continue
    for (var i = 0; i < group.rows.length; i++) {
      var row = group.rows[i]
      row.section = group.title
      row.sectionTitle = i === 0 ? group.title : ""
      row.index = rows.length
      rows.push(row)
    }
  }
  return rows
}

// Section boundaries, for jumps across a long list.
/** @param {Row[]} rows @returns {number[]} */
export function sectionStarts(rows) {
  var starts = []
  for (var i = 0; i < rows.length; i++) if (rows[i].sectionTitle !== "") starts.push(i)
  return starts
}
