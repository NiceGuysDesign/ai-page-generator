import * as React from 'react';
import { useTheme } from 'styled-components';

type Props = React.SVGProps<SVGSVGElement> & { fill?: string; stroke?: string };

/**
 * Two speech bubbles with "Ai", in the style of @strapi/icons: 32×32, paths only, fill = currentColor
 * or an admin theme colour ("neutral500", "primary600"), so the menu colours it like built-in icons.
 */
export const AiChatIcon = React.forwardRef<SVGSVGElement, Props>(
  ({ fill = 'currentColor', stroke, ...props }, ref) => {
    const theme = useTheme() as unknown as { colors?: Record<string, string> } | undefined;
    const color = (c?: string) => (c && theme?.colors?.[c]) || c;
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 32 32"
        width={16}
        height={16}
        fill={color(fill)}
        stroke={color(stroke)}
        ref={ref}
        {...props}
      >
        <path d="M19.517 23.59A9 9 0 1 1 8.44 11.036a11.6 11.6 0 0 0 11.077 12.554Z" />
        <path d="M4.6 24.6 1.2 31.2l8.2-3.4Z" />
        <path
          fillRule="evenodd"
          d="M20 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20ZM14.3 17.3h2.3l.6-2.2h2.7l.6 2.2h2.3L19.6 6.7h-2.1ZM17.7 13.2l.9-3.4.9 3.4ZM24 6.7h2.2v2.1H24ZM24 10.2h2.2v7.1H24Z"
        />
        <path d="M23.2 20.9l6 4.7-1.3-8Z" />
      </svg>
    );
  }
);
AiChatIcon.displayName = 'AiChatIcon';
