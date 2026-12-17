import { createElement } from 'react'

/** Line icons for the accounting home cards: the same shapes the web app draws with lucide-react, inlined so the PWA needs no icon library. */
const nodes: Record<string, [string, Record<string, string>][]> = {
  "users": [
    [
      "path",
      {
        "d": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"
      }
    ],
    [
      "circle",
      {
        "cx": "9",
        "cy": "7",
        "r": "4"
      }
    ],
    [
      "path",
      {
        "d": "M22 21v-2a4 4 0 0 0-3-3.87"
      }
    ],
    [
      "path",
      {
        "d": "M16 3.13a4 4 0 0 1 0 7.75"
      }
    ]
  ],
  "wallet": [
    [
      "path",
      {
        "d": "M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"
      }
    ],
    [
      "path",
      {
        "d": "M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"
      }
    ]
  ],
  "handCoins": [
    [
      "path",
      {
        "d": "M11 15h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 17"
      }
    ],
    [
      "path",
      {
        "d": "m7 21 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9"
      }
    ],
    [
      "path",
      {
        "d": "m2 16 6 6"
      }
    ],
    [
      "circle",
      {
        "cx": "16",
        "cy": "9",
        "r": "2.9"
      }
    ],
    [
      "circle",
      {
        "cx": "6",
        "cy": "5",
        "r": "3"
      }
    ]
  ],
  "creditCard": [
    [
      "rect",
      {
        "width": "20",
        "height": "14",
        "x": "2",
        "y": "5",
        "rx": "2"
      }
    ],
    [
      "line",
      {
        "x1": "2",
        "x2": "22",
        "y1": "10",
        "y2": "10"
      }
    ]
  ],
  "receipt": [
    [
      "path",
      {
        "d": "M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"
      }
    ],
    [
      "path",
      {
        "d": "M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"
      }
    ],
    [
      "path",
      {
        "d": "M12 17.5v-11"
      }
    ]
  ],
  "rotateCcw": [
    [
      "path",
      {
        "d": "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"
      }
    ],
    [
      "path",
      {
        "d": "M3 3v5h5"
      }
    ]
  ],
  "clipboardList": [
    [
      "rect",
      {
        "width": "8",
        "height": "4",
        "x": "8",
        "y": "2",
        "rx": "1",
        "ry": "1"
      }
    ],
    [
      "path",
      {
        "d": "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"
      }
    ],
    [
      "path",
      {
        "d": "M12 11h4"
      }
    ],
    [
      "path",
      {
        "d": "M12 16h4"
      }
    ],
    [
      "path",
      {
        "d": "M8 11h.01"
      }
    ],
    [
      "path",
      {
        "d": "M8 16h.01"
      }
    ]
  ],
  "fileText": [
    [
      "path",
      {
        "d": "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"
      }
    ],
    [
      "path",
      {
        "d": "M14 2v4a2 2 0 0 0 2 2h4"
      }
    ],
    [
      "path",
      {
        "d": "M10 9H8"
      }
    ],
    [
      "path",
      {
        "d": "M16 13H8"
      }
    ],
    [
      "path",
      {
        "d": "M16 17H8"
      }
    ]
  ],
  "chartLine": [
    [
      "path",
      {
        "d": "M3 3v16a2 2 0 0 0 2 2h16"
      }
    ],
    [
      "path",
      {
        "d": "m19 9-5 5-4-4-3 3"
      }
    ]
  ],
  "landmark": [
    [
      "line",
      {
        "x1": "3",
        "x2": "21",
        "y1": "22",
        "y2": "22"
      }
    ],
    [
      "line",
      {
        "x1": "6",
        "x2": "6",
        "y1": "18",
        "y2": "11"
      }
    ],
    [
      "line",
      {
        "x1": "10",
        "x2": "10",
        "y1": "18",
        "y2": "11"
      }
    ],
    [
      "line",
      {
        "x1": "14",
        "x2": "14",
        "y1": "18",
        "y2": "11"
      }
    ],
    [
      "line",
      {
        "x1": "18",
        "x2": "18",
        "y1": "18",
        "y2": "11"
      }
    ],
    [
      "polygon",
      {
        "points": "12 2 20 7 4 7"
      }
    ]
  ],
  "building": [
    [
      "rect",
      {
        "width": "16",
        "height": "20",
        "x": "4",
        "y": "2",
        "rx": "2",
        "ry": "2"
      }
    ],
    [
      "path",
      {
        "d": "M9 22v-4h6v4"
      }
    ],
    [
      "path",
      {
        "d": "M8 6h.01"
      }
    ],
    [
      "path",
      {
        "d": "M16 6h.01"
      }
    ],
    [
      "path",
      {
        "d": "M12 6h.01"
      }
    ],
    [
      "path",
      {
        "d": "M12 10h.01"
      }
    ],
    [
      "path",
      {
        "d": "M12 14h.01"
      }
    ],
    [
      "path",
      {
        "d": "M16 10h.01"
      }
    ],
    [
      "path",
      {
        "d": "M16 14h.01"
      }
    ],
    [
      "path",
      {
        "d": "M8 10h.01"
      }
    ],
    [
      "path",
      {
        "d": "M8 14h.01"
      }
    ]
  ],
  "arrowLeftRight": [
    [
      "path",
      {
        "d": "M8 3 4 7l4 4"
      }
    ],
    [
      "path",
      {
        "d": "M4 7h16"
      }
    ],
    [
      "path",
      {
        "d": "m16 21 4-4-4-4"
      }
    ],
    [
      "path",
      {
        "d": "M20 17H4"
      }
    ]
  ],
  "scale": [
    [
      "path",
      {
        "d": "m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"
      }
    ],
    [
      "path",
      {
        "d": "m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"
      }
    ],
    [
      "path",
      {
        "d": "M7 21h10"
      }
    ],
    [
      "path",
      {
        "d": "M12 3v18"
      }
    ],
    [
      "path",
      {
        "d": "M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"
      }
    ]
  ]
}

export type CardIconName = keyof typeof nodes

export function CardIcon({ name, className }: { name: CardIconName; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className ?? 'h-6 w-6'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {nodes[name].map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  )
}
