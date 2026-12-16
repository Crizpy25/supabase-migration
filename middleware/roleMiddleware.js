
const requireRole = (...allowedRoles) => {
    return (req, res, next) => {
        // Ensure the user is authenticated
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required.'
            });
        }

        // Check whether the user's role is allowed
        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: 'Access forbidden. You do not have permission.'
            });
        }

        next();
    };
};

module.exports = { requireRole };
