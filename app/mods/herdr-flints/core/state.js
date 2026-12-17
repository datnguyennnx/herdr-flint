export function listState() {
  return {
    tab: "issues",
    loading: true,
    error: null,
    repo: null,
    items: [],
    prLoading: false,
    prError: null,
    prItems: [],
    selected: 0,
    solveBusy: false,
    solveNote: null,
    solveError: null,
    solveTarget: null,
    solveMenuOpen: false,
    solveAgents: [],
    solveAgentsLoaded: false,
  };
}

export function issueDetailState() {
  return {
    loading: true,
    error: null,
    repo: null,
    issue: null,
    blocks: [],
    codeStates: [],
    comments: [],
    references: [],
    report: null,
    solveBusy: false,
    solveNote: null,
    solveError: null,
    solveMenuOpen: false,
    solveAgents: [],
    solveAgentsLoaded: false,
  };
}

export function prDetailState() {
  return {
    loading: true,
    error: null,
    repo: null,
    pr: null,
    files: [],
    prepared: null,
    prTab: "conversation",
    references: [],
    report: null,
    solveBusy: false,
    solveNote: null,
    solveError: null,
    solveMenuOpen: false,
    solveAgents: [],
    solveAgentsLoaded: false,
  };
}
