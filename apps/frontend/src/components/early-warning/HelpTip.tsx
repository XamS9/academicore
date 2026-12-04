import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";

/** Contextual help next to an indicator. Reachable with the keyboard. */
export default function HelpTip({ text }: { text: string }) {
  return (
    <Tooltip title={text} arrow>
      <IconButton size="small" aria-label={text} sx={{ p: 0.25, color: "text.secondary" }}>
        <HelpOutlineIcon sx={{ fontSize: 15 }} />
      </IconButton>
    </Tooltip>
  );
}
